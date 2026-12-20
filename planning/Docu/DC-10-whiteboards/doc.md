---
type: "Documentation"
title: "Whiteboards"
description: "Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track."
tags: ["documentation", "DC-10"]
timestamp: "2026-12-20T09:52:04Z"
status: "current"
---

# Whiteboards

## Subject

Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track.

## Scope

**In:** Hosted whiteboards: the whiteboard source format, the whiteboard asset kind with its scopes, search, create and board view, its MCP tools, and the later drawing, collaboration and placement work of the Whiteboards track.

**Out:** Diagrams and their canvas (DC-02), the managed platform's shared storage and permissions (DC-08), and the general MCP server (DC-07).

## Where the code lives

- `src/whiteboard/`
- `src/spec/whiteboard-source.mjs`
- `server/managed/whiteboard-operations.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`

## Source format

The version-one schema accepts an optional `guides` list for reusable editor rulers. An entry such as `{ id: r1, axis: x, at: -125.5 }` is a vertical line at X −125.5 in board units. `axis: y` makes a horizontal line. Up to 100 guides can share a board, and their IDs share the same space as objects, layout cells, areas and steps. The editor omits the key when its last guide is removed. Guides stay out of the reader, search and Fit. An Atlas version from before this change rejects a source containing the `guides` key.

## Delivered increments

### DG-533 — Whiteboard asset kind, source contract and lifecycle

Completed 2026-12-06. Roadmap item: [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md).

**Shipped:** Whiteboards are a hosted asset kind (3076cec0c): a versioned whiteboard source format with schema and starters, Personal and Public scopes with proposal and approval, search and find that include boards, a create dialog and a read-only board view, and the opt-in MCP whiteboards group (contract, read, create, validate, write; API 1.68.0, MCP 4.35.0, schema 131). Lead proof on 0a6644fff: pnpm gate exit 0 (896 s, 1,331 unit files), 11 DB suites green, walk whiteboardCreateWalk and keysWalk green; full proof on merged main by the test supervisor.

**Planned vs delivered:** K14's reference-picker leg moved to DG-540, which owns the picker and its scope page; K14 here covers create, open, reload and search.; K10: a stale proposal into Public is refused, as for a story template (owner decision 2026-12-05); combining one is DG-567.; The board view is read only until DG-534 ships tools; a whiteboard shows no Web or Pages switch.; Migration 131 (all stays all) appends the whiteboards group to unrevoked API keys holding all nine earlier groups.

**Known gaps:** Combining a stale proposal (DG-567); a whiteboard save has no rebase-style merge, a stale save is refused.; Backup restore excludes whiteboards; a folder publication's first revision does not inherit the original's declared-ID set.; A no-query mine listing shows only private documents; area search hits do not yet link with &area= (DG-540).

**Where the code lives:**

- `src/whiteboard/`
- `src/spec/whiteboard-source.mjs`
- `server/managed/whiteboard-operations.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`

### DG-534 — Whiteboard canvas editing: objects, selection, undo and saves

Completed 2026-12-07. Roadmap item: [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md).

**Shipped:** Authors edit a whiteboard in the browser: text, stickies, shapes, connectors, groups and named frames; selection by click, marquee and keyboard; resize, order, undo and redo; and saves that survive a failure, a stale revision, a lost answer and revoked access. MCP writes the same objects through the whiteboard tool (MCP 4.41.0, API 1.73.0). Speed at 5431fb88b, highest p95: feedback 34.1 ms (limit 50), frame interval 16.8 ms (limit 20), cold open 1,023.6 ms for the editor and 939.5 ms for the view (limit 2,000).

**Planned vs delivered:** Snapping, guides, typed geometry, line styles, Add connected item and Tidy selection moved to DG-545; Paste as stickies moved to DG-536.; The speed run was not on a quiet machine (load 5.0 to 10.5) and is not a baseline. It used a production build, one board (representative-v2, whose 20 placements are drawn as plain boxes at this commit), the light theme and headless Chromium. It is repeated on the release head, where placements show their content (DG-537).

**Known gaps:** Not tested: WebKit, Firefox, text rendering on Windows and Linux, a real tablet with touch and pen, a screen reader, and a real input method.; Edits lost to a reload, a crash or a closed tab are not recovered, and objects cannot be compared or restored one by one (DG-541).; Limits of the save after a lost answer, and of very large ink boards, are listed in the item's log.

**Where the code lives:**

- `src/whiteboard/`
- `src/managed/editing/`
- `server/managed/whiteboard-operations.mjs`

### DG-535 — Whiteboard ink and Smart assist

Completed 2026-12-08. Roadmap item: [DG-535](/Roadmap/completed/DG-535-whiteboard-ink/item.md).

**Shipped:** People draw on a whiteboard with a fine pen, a marker and a highlighter in four widths and six theme colours, erase whole strokes, and let Smart assist turn a rough line, arrow or shape into a clean one, with the drawn stroke one undo away. Assistants draw and erase with the same calculations (MCP 4.57.0). Proof: whiteboardInkWalk, whiteboardEditWalk, whiteboardMediaWalk and toolbarsWalk (1,255 checks), managed-mcp 35 of 35, managed-mcp-assets 10 of 10, and a mouse stroke at a frame interval p95 of 16.7 to 16.8 ms (limit 20).

**Planned vs delivered:** Width is a group of four choices instead of a stepper, and the ink preferences are remembered in the browser, not per account.; The 20 strokes that check Smart assist are generated, not recorded from a hand.; Two of the three timing runs had too few frames by the script's own rule; in the 25-stroke run the Mac's power log explains all three stalls, and every stroke was complete.

**Known gaps:** The session on a physical tablet with its pen (palm, feel, stylus speed, strokes drawn by hand) is the owner's step in DG-456.; Not tested: WebKit, Firefox, real touch and pen, and a screen reader. Slow frames right after the pen is lifted are not explained.; Whole strokes only can be erased; fitted shapes are upright and have the standard outline.

**Where the code lives:**

- `src/whiteboard/ink/`
- `src/spec/whiteboard-ink.mjs`
- `src/spec/whiteboard-assist.mjs`
- `src/spec/whiteboard-ink-edit.mjs`
- `server/managed/whiteboard-operations.mjs`

### DG-536 — Whiteboard images, clipboard and quick actions

Completed 2026-12-17. Roadmap item: [DG-536](/Roadmap/completed/DG-536-whiteboard-media-clipboard-quick-actions/item.md).

**Shipped:** Right click, long press or Shift+F10 opens a quick menu that pastes and adds notes, text, shapes, frames, Atlas assets and images at that point. Paste as stickies shows one pale note per line or table cell before one undo step places them. From link stores a copy of a public picture through the documents' guarded download. Crop image shows a part of a picture and leaves the stored picture as it is. On a touch screen the bar has Image and Paste. A board's pictures may take 60 MB together, one picture 12 MB. Assistants do the same over MCP: the whiteboard operation stickies with validate as its preview, crop on images, and pictures by bytes or a public link (MCP 4.64.0, API contract 1.84.0).

**Planned vs delivered:** Image and Paste stand in the bar for touch only; with a mouse the quick menu and the keys are the one way in.; The total of a board's pictures grew from 12 MB to 60 MB; documents keep their limit.; The speed was measured on a Mac in use, not on a quiet one: cold open 1.29 s p95 (limit 2 s), pan frame interval 16.7 ms p95 (limit 20 ms).

**Known gaps:** An Atlas version from before this part cannot open a board that has a cropped picture, and refuses to save a board with more than 12 MB of pictures. Both stay stored unchanged.; An upload checks the right to write the board, not who holds its edit lock, so a picture can be stored in the Media without appearing on the board when the lock passes on during the upload.

**Where the code lives:**

- `src/whiteboard/`
- `src/spec/whiteboard-stickies.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`
- `server/managed/media-services.mjs`

### DG-537 — Whiteboard governed asset placement

Completed 2026-12-07. Roadmap item: [DG-537](/Roadmap/completed/DG-537-whiteboard-asset-placement/item.md).

**Shipped:** Charts, diagrams, documents, stories, single scenes and images stand on a whiteboard with their real content (58326ea926, 805e7ff617). People add them with the picker, by dragging from the Explorer or by pasting Atlas links, and choose the latest or the approved version per tile. A reader without access to a source sees a lock and never its name. MCP places assets at coordinates with either version (MCP 4.48.0). Proof: managed-whiteboard-placement 15 of 15, managed-mcp 34 of 34, whiteboardPlacementWalk and the four reference picker steps.

**Planned vs delivered:** Content stands directly on the board, without a card, outline or title bar (owner decision 2026-12-07).; Placing into a layout cell over MCP moved to DG-538.; The pan was timed with all 20 previews drawn (frame interval p95 16.7 ms, limit 20, on a machine in use), not while they arrive.

**Known gaps:** Not tested: a pan while previews arrive, WebKit, Firefox, real touch, and a screen reader.; Leaving the editor while a pasted link is read drops that paste; up to 20 links are read at once; a link to a scene of a linked section stays text.; An approved tile without content shows the source's current title; other small limits are listed in the item's log.

**Where the code lives:**

- `src/whiteboard/`
- `server/managed/whiteboard-operations.mjs`

### DG-538 — Whiteboard layout containers

Completed 2026-12-17. Roadmap item: [DG-538](/Roadmap/completed/DG-538-whiteboard-layouts/item.md).

**Shipped:** Authors arrange a whiteboard with layouts (b15af3ebd7, ee412a4b74): Grid, Bento, Card and Card grid from the Layout menu or G, with tracks and gaps that can be dragged or typed. Notes, text, shapes, images and Atlas assets are dropped into cells, and a layout moves, resizes and is removed with or without its content. Connectors can end at a cell. MCP creates and changes layouts, places content and Atlas assets into a cell and reads the same cell boxes (MCP 4.60.0). Proof: 1,880 unit tests on the landing base and all 1,068 whiteboard tests again after the stall fix; database suites managed-whiteboard 17 of 17, managed-mcp 36 of 36 and managed-restore-kinds 1 of 1; walk step whiteboardLayoutWalk green; a layout resize with 17 live previews at a frame interval p95 of 16.7 ms (limit 20).

**Planned vs delivered:** The Layout button takes the place of the Frame button; Frame is the first entry of its menu. Properties has no Apply button, because every field there applies at once.; Cards on the board use the workspace cards' color, radius and shadow tokens, not the CoverCard component, which has no form for a fixed box.; documentGalleriesWalk and assetCoverWalk had not run on the landing base when this item was retired; the gallery and cover files are unchanged, and both steps run in the lead's full walk. The database suites ran before the stall fix, which touches only the source check.

**Known gaps:** Not tested: WebKit, Firefox, real touch and pen, and a screen reader. The resize timing was taken on a machine in use and is no baseline.; One object per cell. An older layout stored with cell boxes opens, moves and resizes, but its tracks cannot be changed.; An Atlas version from before this item refuses a board whose layout has tracks or whose connector ends at a cell; this limits a rollback.

**Where the code lives:**

- `src/whiteboard/`
- `src/spec/whiteboard-layout.mjs`
- `src/spec/whiteboard-layout-edit.mjs`
- `server/managed/whiteboard-operations.mjs`

### DG-539 — Whiteboard walkthrough and Story scene

Completed 2026-12-18. Roadmap item: [DG-539](/Roadmap/completed/DG-539-whiteboard-walkthrough-story/item.md).

**Shipped:** A whiteboard has one ordered walkthrough: authors add steps from a selection, frame, layout cell or drawn area, title, caption, reorder by drag or Alt+arrows and preview; readers play it under the board with Previous, Next, keys, swipe, step links and Explore with Back to step. A Story scene of type whiteboard plays the board's own steps before the next scene, pins the board, shows a placeholder to a reader who may not open it, and prints one sheet with the overview and the steps in words. MCP writes steps through the generic whiteboard operations, reads each step's caption and camera, and inserts the scene. Evidence: commit 65d520e928 (migration 144, API 1.88.0, MCP 4.67.0); walks whiteboardWalkthroughWalk and whiteboardStoryWalk green; DB suite managed-whiteboard-story green; step timing p95 47.1 ms (limit 50); fail-without-fix proofs in the log.

**Planned vs delivered:** The PDF sheet draws every placement as a placeholder and reads nothing placed (decision 2026-12-17).; A story shows a board's current publication and never its unapproved draft, as for every pinned kind (W7, decision 2026-12-18).; The position line and the unavailable-board placeholder are the Story's own for every kind, with no whiteboard-only wording; Preview walkthrough is a gray button (one accent per screen).; Phone, reduced-motion and timing checks ran on the board reader on the unbundled dev app, not in a Story scene.

**Known gaps:** Access removed while a Story PDF job runs (W9) relies on the story export's existing check and is not exercised with a whiteboard scene.; Render-backed thumbnails and the PDF text check on a deployment are DG-544 G8; presenter and audience windows for a board scene wait for Present mode in DG-544; real-phone touch play is in DG-456.

**Where the code lives:**

- `src/whiteboard/`
- `src/story-player/adapters/whiteboard-scene.tsx`
- `src/spec/whiteboard-steps.mjs`
- `server/managed/`

### DG-540 — Whiteboard scoped references in Documents

Completed 2026-12-19. Roadmap item: [DG-540](/Roadmap/completed/DG-540-whiteboard-document-embeds/item.md).

**Shipped:** A Document embeds a whole whiteboard, a frame, one walkthrough step, an excerpt of steps, a named area or a drawn rectangle with ::whiteboard{ref scope}; the scope is chosen and edited in the shared reference picker (area chooser with typed bounds), drawn cropped in Web, Pages and PDF with restricted placeholders, live or pinned with Update pins, written as part edges so Used in names the document, and read and written through MCP. Landed 479bdc8dc3 with fixes after; closing walk whiteboardEmbedClosingWalk 44 of 44 (1e852bc7a); DB suite managed-whiteboard-embeds 9 of 9; D10 timing 13 of 13 (typing p95 28.9 ms with six boards, far figures read only when scrolled to, lightbox opens 66 to 98 ms).

**Planned vs delivered:** D10's over-plain bound restated from 10 ms to one frame (16.7 ms): keystroke times are frame-quantized, so 10 ms was below the measure's resolution; recorded in the log 2026-12-19.; D10's lightbox stepping is measured as opening each of the six figures in turn: body figures open alone, only gallery figures step as a sequence.; D8's export half closes on the DB suite, not a walk step: withdrawing access between drawing and recording an export cannot be timed from the walk without a product hook.

**Known gaps:** Used in on a board names the board, not the area or rectangle a document uses; MCP find offers the ::whiteboard insert line for every board whatever the caller edits; a placement asset that is no document ID shows a failed tile with a Try again that cannot succeed; Story sections and slides do not accept ::whiteboard; Tab order across the picker dialog is not measured; in the visual editor End after a click jumped the scroll to the document's foot (cause unsettled).

**Where the code lives:**

- `src/whiteboard/`
- `src/managed/figures/`
- `server/managed/`
- `scripts/tests/whiteboard-embed-timing.mjs`

### DG-541 — Whiteboard review and recovery

Completed 2026-12-18. Roadmap item: [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md).

**Shipped:** Whiteboards can be reviewed and recovered: links and comments for one object, frame or area (a removed target keeps its thread under a dashed pin), Used in for a board and for one frame or layout with unreadable consumers counted, unsaved edits kept on the device and offered again to the same account only, a visual compare of two versions with Restore selected, and the same over MCP (link, anchored threads, Used in part, restore). Evidence: commit 21a0403aeb (migration 142, API 1.86.0, MCP 4.66.0) and craft commit dfdb876b20; both walks green in both themes; DB suites whiteboard-placement 16/16, whiteboard-comments 8/8, whiteboard-used-in 10/10, mcp 36/36, backup, restore and restore-details green; fail-without-fix proofs for R3, R7, R9, R10, R11 and R16 in the log.

**Planned vs delivered:** A step's Used in line moved to DG-539's step list, and the share panel is the existing Access dialog headed Who can open this (decisions 2026-12-17).; The MCP restore verb takes dryRun and idempotencyKey instead of the plan's validate and retryKey.; The craft review (verdict FIX) led to a second commit: alert for lost comment access with Post off for every kind, a clearer recovery offer, the Access dialog naming a whiteboard, Used in opening beside the panel.

**Known gaps:** Touch on a real phone and the highlight's motion, focus rings and measured contrast are judged in DG-456; the craft review saw stills only.; The Access dialog still says diagram for documents, stories and charts; only a whiteboard is named as such.

**Where the code lives:**

- `src/whiteboard/`
- `src/comments/`
- `server/managed/`

### DG-542 — Whiteboard copy and scoped export

Completed 2026-12-19. Roadmap item: [DG-542](/Roadmap/completed/DG-542-whiteboard-copy-export/item.md).

**Shipped:** Whiteboards can be copied whole (independent objects, Atlas references kept) and a frame or selection can be copied across boards with new IDs, internal connectors and a list of what was left out, in the browser and over MCP (whiteboard copy, and copy with ids, MCP 5.8.0). A frame or selection exports as a PNG and chosen frames and steps as an ordered PDF from a dialog with a live preview and Light or Dark theme; AI clients get the same exports as short-lived authorized links. Commits b559c78d1, aa6a70cc0, 5045d17b9, 476642f83 and the craft review fixes 05eb8e11b; craft review PASS in Light and Dark; walk step whiteboardCopyExportWalk with the render service green (42 checks).

**Planned vs delivered:** Line ends in an export: an end leaving the exported box keeps only the arrowhead it was drawn with (24 units inside with a head, 8 without) instead of always gaining an outward arrowhead, so the drawn direction is never misstated; accepted by the lead (2026-12-19).; Starters need no copy path: they are created from built-in starter text with no source board, pictures or IDs (Whiteboards product owner, 2026-12-19).; C6 (a paste whose save answer is lost, then retried) is closed by the shared keyed save path and its existing tests, not by a test of its own; C10 and C15 in the browser are shown with answers the walk fulfils, the server's own refusals proven by the managed-whiteboard DB suite and the managed-whiteboard-export unit test.

**Known gaps:** Known export polish, not fixed: a PDF page's title repeats the frame's own label; the thumbnail caption is small and faint; a segmented choice's selected option reads weaker in Dark; the picture placeholder's wording differs between preview and PDF; the 'not available on this server' sentence is quiet.; Reviewer's non-blocking notes: the PDF page list gives no hint that it scrolls (a bottom fade); a connector entering a frame close to its edge leaves a short stub; a connector crossing a placeholder runs over its text area.

**Where the code lives:**

- `src/whiteboard/export/`
- `src/whiteboard/`
- `server/managed/whiteboard-exports.mjs`
- `server/managed/whiteboard-scope.mjs`
- `server/managed/mcp/whiteboard-tools.mjs`

### DG-543 — Whiteboard merge and consolidation

Completed 2026-12-19. Roadmap item: [DG-543](/Roadmap/completed/DG-543-whiteboard-merge/item.md).

**Shipped:** A whiteboard can be merged into another from its More menu: a preview names the content, the places that update and the blockers; four resumable stages move the content into one frame on the target, rewrite references, check, and move the original to the Trash; old links and MCP reads forward to the target (main bc6454f9b8 server and contract, 9ef541db51 UI, walk step whiteboardMergeWalk 31/31, DB suite managed-whiteboard-merge)

**Planned vs delivered:** Stories are updated through the scenes and documents they place; a Story names a board no other way yet (lead approval, 2026-12-19); Stop merging is confirmed with the accent button, not a destructive one: stopping keeps the original and loses nothing (craft review); A target the person may only read is answered with a sentence in the dialog; the shared picker cannot filter by edit right

**Known gaps:** Story scene scope (a Story excerpt naming one frame or step range of a board directly) is a proposed follow-up; its number is allocated once its prerequisites are on main; The running and failed stage states, the plain Merge button and the Stays as it is list are not reached by the walk and were not reviewed in pictures; Merge is excluded from MCP (owner 2026-12-04): no tool can start, advance or stop a merge

**Where the code lives:**

- `src/managed/whiteboard-merge/`
- `server/managed/whiteboard-merge-services.mjs`
- `server/managed/whiteboard-merge-plan.mjs`

### DG-544 — Whiteboard launch acceptance

Completed 2026-12-20. Roadmap item: [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md).

**Shipped:** The whiteboard first release passed its integrated launch acceptance on the local hosted server: timing on the named desktop (G1: representative night run 15/15, stress day rerun 15/15 after the harness fix 3ea42efc9), recovery with injected failures (G4: whiteboardRecoveryWalk, whiteboardDurableRecoveryWalk, whiteboardMediaWalk and DB suite managed-content-idempotency), the mixed-asset journey in browser and over MCP (whiteboardJourneyWalk with --render, DB suite managed-mcp-whiteboard-journey), keyboard, phone, reduced motion and both themes (G9 to G11), the MCP guide budget (G13), and Present: presenter and audience windows show a board scene in step (G12: presentWalk at c9b8cc546 with DG-620, exit 0, 103 checks, 0 failed, the four G12 checks included). Finding: docs/findings/2026-12-20-whiteboard-launch-timing.md.

**Planned vs delivered:** Milestones 1, 3, 4, 5, 7 and 8 were reworded to their local scope; the steps only the owner or a live system can do moved to DG-456 (owner rule 2026-10-11).; The G1 stress board was rerun alone by day in a bench slot, since only its marquee check lacked samples; the representative board is cited from the night run (supervisor decision 2026-12-20).; Milestone 6 was proved by DG-620's presentWalk run, which carries the G12 helper and the audience window without zoom controls (whiteboard product decision 2026-12-19).

**Known gaps:** DG-456 holds the owner and live-system steps: the G2 tablet session on the reference Android tablet (its thresholds and the stylus check).; DG-456 holds the deployed-release run (G5 to G8): the whiteboard journey and its hosted MCP twin, live and approved routes, render-backed thumbnails, Story PDF and board export with three real accounts.; DG-456 holds the paired first-use study with six people (G14) and the owner's read of the whiteboard launch release notes (G15).

**Where the code lives:**

- `scripts/tests/helpers/whiteboard-present-walk.mjs`
- `scripts/tests/whiteboard-timing.mjs`

### DG-545 — Whiteboard precision, line styles and arrange commands

Completed 2026-12-07. Roadmap item: [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md).

**Shipped:** Objects on a whiteboard snap to the grid, to other objects, to equal gaps and to reusable ruler guides; size and position can be typed; lines are clean or sketched and solid, dashed or dotted; a selection can be tidied with a preview, and a connected shape added in one step (cbe18b70c2). MCP does the same with the same calculations (MCP 4.51.0). Proof: whiteboardPrecisionWalk, managed-mcp 34 of 34, and a drag with visible guides at a frame interval p95 of 16.8 ms (limit 20, on a machine in use).

**Planned vs delivered:** This item also built the floating selection bar, which DG-534 shipped without.; One MCP call names at most 2,000 objects in align, distribute and tidy operations.

**Known gaps:** An Atlas version from before this item refuses a board whose source has guides; this limits a rollback.; Not tested: WebKit, Firefox, real touch and pen, and a screen reader. No fail-without-fix run is recorded for rows P11 and P12. The rulers cover the canvas's keyboard focus line on the left and top.

**Where the code lives:**

- `src/whiteboard/`
- `src/spec/whiteboard-arrange.mjs`
- `src/spec/whiteboard-line-style.mjs`
- `src/spec/whiteboard-precision-edit.mjs`

### DG-567 — Combine a stale whiteboard proposal

Completed 2026-12-19. Roadmap item: [DG-567](/Roadmap/completed/DG-567-whiteboard-stale-proposal-combine/item.md).

**Shipped:** The author of a stale whiteboard proposal combines it with the board Public holds now: GET/POST /api/v1/proposals/{id}/whiteboard-combine and the dialog 'Combine with the published board' replace 'Bring up to date' for a whiteboard. Changes to different objects or properties combine on their own; a property both sides changed (geometry and text whole, each style key separate) or a delete against a change is a conflict the author chooses, with 'Keep all' for either side; broken references follow the copy rules, shown in a note. 'Combine and propose again' saves the copy, withdraws the stale proposal and submits the new one in one transaction; the new proposal lists the withdrawn ones (earlierProposalIds). Pictures published meanwhile reach the copy's Media. MCP still refuses a stale whiteboard proposal and names the browser combine (rule whiteboard-combine). Evidence: DB suite managed-whiteboard-combine 8/8 with fail-without-fix proofs, walk whiteboardCombineWalk green in Light and Dark, craft review fixed or recorded in log.md; API 1.120.0 and MCP 5.24.0 placeholders.

**Planned vs delivered:** No migration and no new transaction site: the combine runs in the review services' existing withProjection, and the withdrawn proposal is reached through history (earlierProposalIds on the proposal and its review) rather than a new column.; The combine's save is the one trusted caller of prepareSave's returnedByBase, so objects Public's board holds that the copy's chain retired come back with their IDs; no route or MCP tool can set it.; Milestone 4 (craft review) was added by the supervisor on 2026-12-19; its findings changed the unusable primary into a focusable gray plate that moves the focus to the first open choice.

**Known gaps:** Combine is browser-only by owner exclusion (MCP keeps refusing); the focus after a successful combine and the meta text's contrast were not asserted.

**Where the code lives:**

- `src/spec/whiteboard-combine.mjs`
- `src/managed/whiteboard-combine/`
- `server/managed/whiteboard-combine-services.mjs`
- `server/managed/review-services.mjs`

### DG-620 — The audience window draws a board scene without the board's zoom controls

Completed 2026-12-20. Roadmap item: [DG-620](/Roadmap/completed/DG-620-the-audience-window-draws/item.md).

**Shipped:** When a story with a board scene is presented, the audience window draws the board as a projection without its zoom controls at every step, while the presenter window, the story reader and the editor keep them (c9b8cc546). Proof: presentWalk G12 at c9b8cc546, 103 checks, 0 failed; story-whiteboard-adapter 8/8, the new case failing without the change (7/8); typecheck, audit-ui and story-route-modes 31/31 green.

**Planned vs delivered:** The controls are left out of the audience window's board (not mounted), not hidden with CSS, so nothing there can be focused or pressed.

**Known gaps:** The board canvas's own keyboard zoom keys stay bound in the audience window; nobody types there, so they are left as they are.; Checked in Chromium only; WebKit, Firefox and a second physical screen were not run.

**Where the code lives:**

- `src/whiteboard/whiteboard-view.tsx`
- `src/story-player/adapters/`
- `src/story-player/page/`
