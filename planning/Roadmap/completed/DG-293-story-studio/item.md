---
type: "Roadmap Item"
title: "Story studio: map, outline, scene, connection and route editing on the brand-ui flow canvas"
description: "Author a story visually: a map built from the brand-ui flow components with scene cards, expandable sections, contextual insertion of slides and assets, connection editing with meanings, a route editor for named routes with essential and optional stops, an outline for keyboard-only authoring, drag that moves position without changing navigation unless dropped on a route, focused scene editing that returns to the map, and Undo with source-preserving saves."
tags: ["roadmap", "DG-293"]
timestamp: "2026-12-19T15:21:53Z"
status: "done"
depends_on: ["DG-287", "DG-225", "DG-292"]
effort: "L (7–8 days)"
mcp: "in-item"
priority: "P1"
---

# Story studio: map, outline, scene, connection and route editing on the brand-ui flow canvas

## Goal

Author a story visually: a map built from the brand-ui flow components with scene cards, expandable sections, contextual insertion of slides and assets, connection editing with meanings, a route editor for named routes with essential and optional stops, an outline for keyboard-only authoring, drag that moves position without changing navigation unless dropped on a route, focused scene editing that returns to the map, and Undo with source-preserving saves.

## Why it matters

Owner decisions S6, S7, S10 and S21: visual editing on the existing flow surface, with substantial UI/UX care, and authored named routes. The studio is the first journey (start a story) and the surface where every other journey begins.

## Milestones

- [x] Map and outline over the compiled story structure; positions stored separately from topology (gate 5: a drag writes a layout move only); the ten studio review gates pass in browser tests on the studio harness and the hosted walk steps `storyStudioWalk`, `storyStudioMapWalk`, `storyStudioWireWalk` and `storyStudioGroupsWalk`. Gate 4 follows the owner's change of 2026-11-07 (the order changes on drop, with Undo, instead of preview then confirm); gate 7's preview is the story's own reading view (one story tab, workflow correction 2026-11-13), whose enter and return DG-292 proves; gate 8's reuse is proven by DG-294, the studio's extension points here (see the log, retirement audit).
- [x] Scene editing: a slide scene opens the DG-225 editor in place and returns to the same card, selection and camera (`storyStudioWalk`); native scenes edit entry state and explanation (`story-studio-chooser-browser.mjs`); the source changes only in the intended lines (byte-diff tests: those two and the scene operation fixtures).
- [x] Connections and routes: Continue/Explore/Go-to editing (`story-studio-map-browser.mjs`, the connection panel tests, `storyStudioMapWalk`); routes are built on the story page's Flow canvas, where DG-413 milestone 7 moved the route editor, with stop, optional and off per route (`storyRouteMapEditWalk`) and route-only steps; the route plans change only their own lines (criterion 11 byte-diff tests); the default route is the main path, shown as Main.
- [x] Recovery: invalid drop, unavailable asset, rejected save (Try again) and a conflicting save (the whole-story conflict every hosted editor has: Compare, Keep mine, Use theirs; edits kept) each have a visible state and a way back (browser test).

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan (RS-18 output "Storytelling delivery plan") on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 study 1 (identities and envelope grammar, closed before DG-287) and study 2 (nested reuse and contextual return, so the map draws sections and instances the way navigation treats them) have closed. The DG-225 slide editor must have landed, because a slide scene opens that editor in place.

## Story workflow correction (owner 2026-11-13)

The owner approved the [workflow review](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-11-13-story-workflow-ux-review.md) for implementation. These requirements supersede any ambiguous default-entry or presentation-return wording below:

- A fresh open of an existing story shows **Storyline in viewing mode**: an ordered overview of all permitted scenes and routes with previews. Opening never writes content or implicitly enables editing. Explicit scene links keep their scene.
- Storyline, reading a scene and authoring share one correctly titled story asset tab. Storyline is directly reachable, including from scene reading and authoring. Edit story deliberately enters authoring; creation remains an explicit authoring flow. Activating an existing authoring tab preserves its unsaved context.
- Present uses the version currently being viewed or edited, clearly labelled, after saves complete successfully. Failure blocks launch with a recovery message; it never substitutes an older publication.
- Exit presentation returns to its launch context; a direct presentation link returns to Storyline. Scene and route context and keyboard focus are retained where applicable.
- Verification covers Home/tree/search/direct links, one tab identity, explicit edit/Done, preview and route discovery, published versus draft presentation, save failure, direct presentation exit, keyboard and desktop/phone in both themes. Restricted scenes disclose no title or thumbnail.

This is a coordinated correction across Explore, Studio, Present and shell navigation. Existing broader milestones remain open until independently proven. The UI correction itself adds no hosted mutation or MCP capability; any necessary API change must carry its own documented contract and MCP disposition.

## User problem and resulting behaviour

An author today has a Markdown-only presentation source with no editor (the kind opens as Markdown) and no way to see or shape a story's structure. After this item, explicitly editing a story opens the **studio**: a map on the brand-ui flow canvas (the same `src/compat/flow` re-export of `@elabs-ai/components-flow` that `src/panes/canvas-pane.tsx` composes) with one card per scene, section frames that collapse and expand, and edges whose meaning (Continue, Explore-and-return, Go-to) is visible as a label and glyph. An outline beside the map lists the same structure for keyboard-only authoring and shows the default route in order (the former "sorter" of DG-225 becomes this route view). Insertion is one model with several entry points: the + on a card's continuation port, the outline's Insert, the canvas context menu and the route editor all open the same chooser (new slide, existing Atlas asset as a full-stage scene, section, linked section from DG-294). Editing a slide scene opens the DG-225 slide editor in place and returns to the same card, selection and camera; editing a native scene edits only its entry state (which diagram step, which illustration frame, which document heading, demo URL, video poster) and its reader explanation and notes, never the asset's content. Dragging a card moves its position only; the story's navigation changes only when a card is dropped onto a route slot or an edge is reconnected, and the studio previews the exact connection change before applying it. Every save writes the authored source with span-scoped splices keyed by ids (the DG-225 rule), so the Markdown differs only in the intended lines, and Undo restores the exact previous structure.

## Scope

- Map: flow canvas with scene cards (title, type glyph, thumbnail from the last build or the asset's picture, ownership badge, state), section frames (collapsed card with three miniatures and count; expanded frame with its own ports; focus section with breadcrumb), edges with meaning labels, route-only transitions drawn distinctly; positions stored in a layout block of the source separate from topology (DG-287 envelope), per author view, never changing navigation.
- Outline: the compiled structure as a tree with the default route first; keyboard insertion, reorder (with the connection-change preview), rename, delete; selecting an outline node selects the card and frames it.
- Chooser: new slide (layout picker from the DG-222 template), existing asset as a scene (diagram, illustration, document excerpt by heading, image, demo URL, video per DG-290's decided source model), new section (empty with "Add first scene" and a named completion placeholder), create section from a selected connected set (boundary preview, crossing links must be included, mapped or left out), linked section (opens DG-294's picker).
- Connection editing: create, retarget, relabel, change meaning, delete; a Go-to that leaves a route context is drawn and labelled as such; cycle and dangling-connection diagnostics from the DG-287 story stage shown at the card and in a Validation tab.
- Route editor: named routes with essential and optional stops, drag a stop in/out, reorder, set the default route (S21: the author's main path), estimated duration per route from scene estimates, route-only transitions.
- Scene editing: slide scenes in the DG-225 editor in place (its views, slot editing, box drag stay DG-225's); native scenes in a scene panel (entry state, explanation, notes, fallback for demos, poster for video); "Open asset" opens the asset's own editor in a new tab.
- Save: source-preserving splices, the shared hosted conflicting-save state with kept edits and compare (DG-213 compare chrome; Keep mine or Use theirs for the whole story), rejected save with Try again and a download of what is on screen (lead ruling 2026-12-19; see the log).
- Ten studio review gates (studio design §12) run as task-based browser tests on the hosted app.
- Walk step `storyStudioWalk`.

## Exclusions

- Slide content editing itself (views, slot editing, box drag, layout picker, validation tab inside a slide): DG-225 as amended.
- Linked-section discovery, insertion rules, inputs, impact view and breaking-change refusal: DG-294 (the studio only opens its picker and draws its instances).
- Readiness report and the consolidated recovery catalogue: DG-295.
- Presenting and exploring: DG-291, DG-292.
- MCP parity of every operation: DG-227 as amended (same operations, same validation; the studio must not grow an operation MCP cannot perform).
- Scrollable reading pages as a scene type (S13), guest editors (S12), offline (S18), polls, co-presenting, recording, adaptive routes.
- Workspace tabs, pane widths and shell identity: DG-284 (soft dependency: the studio adopts its tab and pane contracts when they land and does not wait for them); visual craft and motion: DG-285.
- AI drafting inside Atlas: Atlas calls no model; AI authoring is an external MCP client (DG-227).

## Dependencies and blocking decisions

- DG-287: the envelope (scenes, sections, connections, routes, layout block, identities) and the story diagnostic stage the studio displays.
- DG-225 as amended: the slide editor the studio opens in place; its sorter milestone becomes the route view here.
- DG-292: the audience preview (Explore in a side tab, gate 7) is DG-292's Explore surface; the studio adds no second player.
- DG-226 as amended (soft): scene thumbnails on the outline and map once its service lands; until then the cards show the scene title and type glyph only.
- DG-284 (soft): tab and pane contracts; DG-285 (soft): craft pass after the studio works.
- RS-26 study 1 (closed before DG-287) and study 2 (how instances and nesting are drawn and returned to).
- Owner decisions S3 (right continues, down explores), S6, S7, S10, S13, S21, S22 (full reuse — the chooser must offer linked sections from the first release), P4 and P13 (visual editor scope), P14 (positions written back as attributes).
- Blocking until decided: the video source model (RS-26 study 7) decides what the chooser's "video" entry asks for; until then the entry is hidden behind the study's outcome, not stubbed.

## Module boundaries and contracts

- Canvas mechanics (nodes, edges, ports, selection, pan/zoom, drag) come from `@elabs-ai/components-flow` through `src/compat/flow` exactly as `src/panes/canvas-pane.tsx` uses them; Atlas owns scene meaning, section boundaries, validation, permissions, drafts and publication (authoring study §13). No second canvas implementation.
- New `src/story-studio/` (map, outline, chooser, route editor, scene panel) as React over a studio store that holds the compiled structure plus layout; all structure edits go through operations in `src/spec/` (React-free) that DG-227's MCP tools share, so a visual edit and an MCP operation produce the same bytes (concept §14 "Authoring parity").
- Source splices: the DG-225 span-scoped splice service keyed by scene and section ids; idempotence test on the pilot source.
- Server: saves go through the existing content services with etag and revision preconditions (409/412 as `docs/managed-platform-contract.md` specifies); the story diagnostic stage runs on save (DG-287); permissions: readers may open the studio read-only and insert nothing; editors edit; a linked section's internals are read-only here regardless of rights on the source (authoring study §4 table).
- Thumbnails: last build state per scene from DG-226's renderer when it exists; before that, the asset's own picture or a type glyph. Thumbnails of restricted parts never render (DG-226 amended).
- Walk: `storyStudioWalk` under `walkSteps` in `scripts/tests/managed-e2e-browser.mjs`.

## UI states and recovery

| State | What the person sees and can do |
| --- | --- |
| Light / dark | Map, cards, frames, edges, outline, chooser and route editor from brand-ui tokens; both themes screenshot. |
| Desktop | Map centre, outline left (collapsible), scene panel or route editor right, Validation tab in the right panel; breadcrumb above the map for focused sections. |
| Phone (≤ 480 px) | The outline is the primary surface: insert, reorder, rename, edit explanation and notes work; the map is read-only with pan and zoom and "Open on a larger screen" for drag; no horizontal page scroll. |
| Keyboard | Every card, edge, port and insertion point reachable through the outline and context controls; drag is never the only route; Escape closes the current operation first, then returns context; returning from the slide editor restores focus to its card; status messages announce completed moves without re-reading the canvas (studio design §11). |
| Empty (new story) | One card "Add first scene" at the start of the default route, the chooser open, a short orientation line; nothing else on the canvas. |
| Populated | As described; large stories (RS-26 study 8's representative story) keep card text readable through focus-section rather than shrinking every card. |
| Restricted (asset the author may not read, or a linked section whose source is restricted) | Card shows the placeholder status, no title or thumbnail; the author can remove the scene or keep it; opening is refused with the status. Reader of the story without edit rights: studio opens read-only with every editing control disabled and labelled. |
| Failure: invalid drop | Named reason at the target and an announced message; card restored; "Move to…" offered as an alternative. |
| Failure: unavailable asset during insertion | Chooser row disabled with the status; nothing inserted. |
| Failure: rejected save | Draft kept, "Not saved." with Try again and a download of what is on screen (the shared hosted save state); no silent navigation loss. |
| Failure: conflicting save | Draft kept, the shared hosted conflict banner: Compare (DG-213 chrome) between the new revision and the draft, Keep mine or Use theirs for the whole story; nothing duplicated (lead ruling 2026-12-19: one conflict model across hosted editors). |
| Source updated while authoring (linked section) | Informational notice on the frame, refreshed preview, local framing intact (DG-294 supplies the event). |
| Reduced motion | Immediate camera changes, no zoom flights, same focus destinations. |

## Acceptance criteria

1. Review gate 1: start empty, add a slide, insert a diagram scene after it, insert a slide between them; the compiled structure has three scenes in that order on the default route and the source changed only in the inserted lines (browser test plus byte-diff).
2. Gate 2: recognise each scene of the pilot from the map by title and type glyph; edit the intended slide in the DG-225 editor and return to the same card, selection and camera (browser test).
3. Gate 3: expand a section, find its optional branch, focus it, collapse it; the route is unchanged and collapsed state of nested descendants is preserved (browser test).
4. Gate 4: reorder two scenes by dragging onto a route slot; the continuation preview names the change; after confirm the default route changed; Undo restores the exact previous route and positions (browser test plus byte-diff).
5. Gate 5: move a card spatially; the compiled topology and the default route are byte-identical before and after; only the layout block changed (byte-diff test).
6. Gate 6: add a full-stage Atlas asset and an asset inside a slide (DG-224); neither is copied — the source holds references with the asset's id (byte-diff test).
7. Gate 7: add an optional detail with a labelled Explore connection; the audience preview (DG-292's Explore in a side tab) enters and returns correctly (browser test).
8. Gate 8: this item ships the extension points the picker, ownership badge and inputs panel plug into (component test with a stub section); the gate itself (reuse a live section from the picker, inspect its ownership badge, personalise one declared input, move it intact, internals not editable) is proven by DG-294, which owns those surfaces.
9. Gate 9: complete insertion and reorder with keyboard and outline alone; a recording is attached (browser test with keyboard events).
10. Gate 10: invalid drop, unavailable asset, rejected save and conflicting save each show their state and recover without lost work (browser test with injected failures).
11. Route editor: create a second named route sharing four scenes with the default route, set essential and optional stops, set it as default and back; the envelope's route list and default flag change only in those lines (byte-diff test).
12. Authoring parity: each of the operations above, replayed as the DG-227 MCP operation on the same source, yields a byte-identical revision (fixture test shared with DG-227).
13. Read-only: a reader without edit rights opens the studio with every editing control disabled and labelled, and no save route is called (browser test plus DB test that the save is refused if attempted, with 403 or 404 as every other write of a reader is in the managed platform contract).
14. Phone: at 360 × 740 the outline performs insert, reorder and rename; no horizontal page scroll (browser test, both themes).
15. Timing: opening the studio and selecting a card within the budgets re-derived on 2026-12-19 with RS-26 study 8's own rule (worst + 25 %, rounded up to 5 ms; the study 8 note, its dated section): map open 90 ms (sections collapsed) and 115 ms (30 cards), phone open 50 ms, card select 60 ms, script and layout of a select 15 ms; the representative large story stays usable (browser measurement, run by hand).
16. Design review: screenshots of the empty, populated, large and failure states in light and dark reviewed by the owner before landing (owner rule 2026-10-27: green gates are not design approval).

## Verification and evidence

- Local: operation fixtures (before / operation / after, byte-exact) for insert, reorder, connect, relabel, route edit, section create and layout move; idempotence of the splice on the pilot; story diagnostic fixtures from DG-287.
- Database: save with stale etag (409/412), read-only refusal (403), conflicting-save compare data (managed DB suite).
- Browser: the ten review gates and criteria 11–14 against the hosted app, desktop and phone, light and dark, keyboard run recorded.
- Hosted: walk step `storyStudioWalk` (open a story seeded from the DG-287 fixture, add a slide and a diagram scene, connect a detail, set the default route, save, reopen; creating a story from the create menu is DG-228's `storyStartersWalk`).
- Production: none required beyond what DG-456 records for the pilot.
- Observed: creator usability sessions as the studio design §12 asks — completion, misclicks, mistaken ownership edits, unexpected navigation, recovery success — recorded as a finding; usability targets are set after the first sessions, not invented here.
- Not evidence: the RS-18 studio prototype (`2026-10-31-story-studio.html`) proves prototype mechanics only.

## Compatibility and migration

- No story content exists before DG-287 (S20); the seeded corporate template and the presentation fixtures are renamed there, not here.
- The diagram editor and `CanvasPane` keep their behaviour; the studio adds a second consumer of `src/compat/flow`, no change to the package pin (`patches/` and `src/compat/` policy).
- The DG-225 slide editor keeps its own tests; opening it from the studio adds a return contract (card, selection, camera) and nothing else.
- Documents referencing scenes (`::scene`, `::section` parts) are unaffected by layout moves because ids are stable (DG-287, RS-26 study 1).
- DG-284 tab and pane contracts: when they land, the studio adopts named modes and pane widths without changing its operations.

## Risks and assumptions

- Risk: the flow package's drag model may not expose a "drop onto route slot" distinct from reposition; the studio design §7 requires both. Mitigation: a prototype step in the first days of the item, before the route editor; if the package cannot, the route slot drop is replaced by the outline's reorder and a Move action, and the gate 4 test adapts.
- Risk: span-scoped splices for sections and routes in the envelope are more complex than slide attributes; RS-26 study 1 must settle the grammar so splices stay line-local.
- Assumption: the DG-225 editor can be hosted in a pane and return focus; if it owns the whole page, the "in place" rule degrades to "in a tab with return", which the design accepts but the gate 2 test must then check.
- Assumption: thumbnails before DG-226 are type glyphs and asset pictures; this is acceptable to the owner as an interim (to be confirmed at design review).
- Risk: the large-story representative size is unknown until RS-26 study 8; the map's focus-section approach is the design answer, not a performance guarantee.
