---
type: "Roadmap Item"
title: "Story page as a route map: compare routes, preview scenes, and edit routes on the map"
description: "Rework the story page (the opening a reader sees, DG-360) around one route map: a large title and description, a route chooser that states each route's audience and what it adds or skips against the main route, a live preview stage, a map with one line per route over shared scene columns and optional detours as dashed branches, and the chosen route's scenes in order. The same line is the progress rail in the reader and the summary at a route's end. In Edit the map is the editor: stops are added and removed on a route's line, and routes, scenes, detours and the cover are managed on the page with the studio's undo."
tags: ["roadmap", "DG-361"]
timestamp: "2026-11-19T18:00:00Z"
status: "active"
mcp: "in-item"
---

# Story page as a route map: compare routes, preview scenes, and edit routes on the map

## Goal

Rework the story page (the opening a reader sees, DG-360) around one route map: a large title and description, a route chooser that states each route's audience and what it adds or skips against the main route, a live preview stage, a map with one line per route over shared scene columns and optional detours as dashed branches, and the chosen route's scenes in order. The same line is the progress rail in the reader and the summary at a route's end. In Edit the map is the editor: stops are added and removed on a route's line, and routes, scenes, detours and the cover are managed on the page with the studio's undo.

## Why it matters

On today's story page every route card shows the same cover and the same first titles, because routes share their opening scenes, so the one thing that differs between routes (the path) is invisible until a second click, and never side by side. The cover is drawn three times above the fold, the Scenes tab is a flat grid that shows neither which routes a scene is on nor that a scene is an optional detour, and the reader spends a third of its width on an empty explanation panel. Owner review 2026-11-19: the page works but is boring and not functional.

## Milestones

- [x] Owner decisions recorded before any build: (a) the route map replaces or complements the per-route story map page of DG-360, (b) scene order on the page is story-wide, (c) a new scene joins the route being edited at the clicked position, (d) deletes are immediate with Undo and no confirmation dialog
- [ ] Page model and contract, React-free in explore-model.ts: merged scene column order across routes, per-route stops and pass-throughs, route difference against the main route (adds, skips), detour rows from Explore connections, route membership per scene, restricted scenes as untitled locked stops, a defined fallback for routes whose order conflicts; unit tests on fixtures including a 40-scene story
- [ ] Read page: hero with title, description, route chooser (radio group) and one Start or Continue button for the chosen route; preview stage showing the cover, or the scene under the pointer or focus; route map with legend; scene cards for This route and All scenes with route marks; visited stops and Continue from the tab session only (S16); light and dark themes; keyboard access to every stop (N11)
- [ ] Reader and route ending: the chosen route's line as a clickable progress rail with current and visited stops, Next naming its destination, detours as labelled choices with Return and Continue route, explanation panel only when the scene has an explanation, a scene opened on its own keeps only Back to story; the ending lists unopened detours and, per other route, the scenes not yet seen
- [ ] Edit on the page: empty positions on the chosen route's line add a stop and a stop removes it; New route, Duplicate, Rename, Make main route, Delete route; add a scene between two columns; select a scene to rename, move earlier or later, set as cover, add a detour by picking its target, or delete; title and description in place; every change is one studio operation on the undo stack
- [ ] MCP parity: each page edit maps to an existing story_write operation or adds one (route duplication and story-wide reordering are the candidates), with the documented row in docs/managed-mcp.md, the stories skill reference and a contract version bump
- [ ] Phone layout: the chosen route as a vertical line of stops with detours as dashed rows, a segmented route chooser and a full-width Start button
- [ ] Browser proof: story explore walks and managed-e2e-browser updated to the new page, a keyboard-only run of the pilot story, a new edit walk step covering route and stop edits with undo

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Context and owner decisions

- Owner review 2026-11-19: the DG-360 story page works but reads as boring, poorly designed and not functional; the owner asked for a new concept and, after reviewing the prototype ("looks much better"), for this item and for the edit flow to be part of it.
- Design reference: the interactive prototype "Atlas story opening — the Line Map concept" in the owner's Claude artifacts (`claude.ai/artifact/WN9b7MpufnoTTC5dSzoQXH`): one artboard with the read page, the reader, the route ending and the working edit flow, and one phone artboard. Its content is invented sample content with the structure of the "Walkthrough with detours" template (Main, Deep dive, one Explore detour) plus a third route, a second detour and two scenes. It is a design study, not product code: it was checked in a local render only, never in the hosted app.
- This item replaces the DG-360 story page (Routes and Scenes tabs of cards). The following DG-360 decisions stay in force unless the owner changes them here: scene counts instead of minutes; a scene opened on its own shows only Back to story; a title edited on the page renames the story in the library; the main route cannot be deleted and deleting a route keeps its scenes; Edit opens the page itself with the bar's view switch; tab-only session state (S16), nothing stored for the account.

- Owner decisions 2026-11-19 (the four open decisions below, answered):
  1. Route map versus the per-route story map page: **keep both**. The page map is the overview of every route; the per-route visual story map of DG-360 stays for detailed and long-story reading, and `&route=<id>` keeps opening it.
  2. Scene order: **story-wide**. Earlier and Later move a scene in every route that uses it; a route with its own order is built in the Map view and drawn on the page by the model's fallback.
  3. New scene: **at the clicked position, added to the route being edited**; other routes pass through it. This replaces DG-360's "a slide after the main route's last stop" on the page.
  4. Deleting: **immediate with Undo, no confirmation dialog**; a scene that is some route's only stop cannot be deleted; the main route still cannot be deleted and deleting a route keeps its scenes.

- Owner decision 2026-11-19 (new route): creating a route offers a choice: start blank, or copy an existing route (its stops in order). A route needs at least one stop (`createRoute` refuses an empty list), so what a blank route starts with is settled in the plan.

- Owner decisions 2026-11-19 (plan review): a blank route starts with the story's first scene (the main route's first stop); drag to reorder is not rebuilt on the page, because the studio map already drags stops into place, and the page links to it ("Arrange in map"). Owner go-ahead on the delivery plan below, 2026-11-19.

### Delivery plan (owner go-ahead 2026-11-19)

**Page model** (React-free): `src/story-player/explore/route-order.ts` merges the routes' stop orders; `src/story-player/explore/route-map-model.ts` builds the map. Columns are top-level stops: a linked (shared) section is one column with its scene count, an owned section's scenes are their own columns under a bracket.

- `mergeRouteOrder(routes) → {order, conflicts}`. Every pair of neighbouring stops on a route gives "a before b"; the main route's pairs are added first, then each other route's in authored order. A pair that would close a cycle is not added and is recorded as that route's conflict. A topological sort orders the stops, ties broken by first appearance (main route first). Deterministic.
- `routeMapModel(manifest, nav) → {columns, routes, detours, detourRows, unplaced}`. `MapColumn {key, index, kind, title|null, type|null, restricted, sceneCount, section, routes, hasExplanation}`; `RouteLine {id, title, audience, main, cells (stop with position and outOfOrder, pass, none), stops, scenes, first, difference {adds, skips} | null, conflicted}`; `Detour {connection, from, fromColumn, to, toColumn|null, label, restricted, row}`; `unplaced` lists scenes no route stops at and no detour reaches.
- Fallback: the main route's order wins; a conflicting route is drawn over the merged columns with its out-of-order stops marked (icon and the text "out of story order"); its cards and reader follow its own order.
- Spike (2026-11-19): the pilot gives 10 columns, the 40-scene stress story 30 columns, a crafted conflict is detected; each under 0.2 ms.

**Page edits** go through the studio's existing plans (`src/story-studio/route-model.ts`, `map-drop.ts`), one apply and one Undo each: add a stop `addStopPlan` (extended with a position), remove a stop `removeStopPlan`, New route Blank `createRoute` with the main route's first stop, Copy and Duplicate `newRoutePlan` generalised to any route (one `createRoute` with its stops and optional), rename, make main and delete route, "+" between columns through the studio chooser and `insertScene`, rename scene, cover, detours (`connectionPlan`, `relabelConnection`, `deleteConnection`), delete scene `removeScene`. Earlier and Later are story-wide: the scene's neighbour in the merged order sits directly next to it on every route that has both, so the page batches `moveStopPlan` for each such route through `followMainLine` (no new operation; `story_write` already accepts the batch). The one new operation is `setRouteAudience {route, audience|null}`, contract `3.5.0`.

**Behaviour beyond the prototype:** restricted scenes are a lock with no title or picture everywhere; keyboard: the route chooser is a radio group, the map is one tab stop with roving focus (Left and Right along stops, Up and Down between lines and the detour row, Home and End, Enter), focus drives the preview; about 40 scenes: at least 32 px per column, sideways scroll with sticky route labels beyond that, titles in the preview and accessible names below 72 px; audience and detour label are edited inline.

**Packages, in order:** (1) merge and page model with unit tests (pilot, 40-scene, restricted, conflict); (2) read page (walk steps `storyPageReaderWalk`, `exploreWalk`, `storyKeyboardWalk`; revive the study 8 render budget); (3) reader and ending, then a hosted browser pass; (4) edit on the page and `setRouteAudience` (walk steps `storyPageEditWalk` and a new `storyRouteMapEditWalk`); (5) MCP parity (docs, skill, capabilities fixture, 3.5.0); (6) phone layout, then a hosted browser pass and READY to the supervisor.

### Open owner decisions (first milestone)

1. Route map versus the per-route story map page. DG-360 (2026-11-18): a route click opens that route's visual story map. The concept shows every route on the page instead, which saves a click and makes routes comparable. Options: (a) the page map replaces the route page and `&route=<id>` only selects the route on the page; (b) both stay, the page map as overview and the route page for long stories. Risk of (a): a story of about 40 scenes needs horizontal scrolling or stops without titles.
2. Scene order. The map needs one column order. Proposed: order is story-wide on the page, so Earlier and Later move a scene in every route that uses it; a route with its own order is built in the Map view and drawn on the page by the fallback of the model milestone.
3. Where a new scene goes. DG-360 (2026-11-19): a slide after the main route's last stop. Proposed: a slide at the clicked position, added to the route being edited.
4. Deleting. DG-360 uses a confirmation dialog for routes and scenes. Proposed: immediate with Undo; a scene that is some route's only stop cannot be deleted.

### What exists already

- The page model computes routes, previews, branches and sections (`src/story-player/explore/explore-model.ts`); the page is `src/story-player/explore/opening.tsx`, its edit host `src/managed/story-page-edit.tsx`, the reader `scene-view.tsx`, the overlay map `story-map.tsx`.
- Studio operations that cover the page edits (`src/spec/story-ops/story-ops.ts`): `createRoute`, `renameRoute`, `deleteRoute`, `setDefaultRoute`, `addStop`, `removeStop`, `moveStop`, `insertScene`, `removeScene`, `renameScene`, `createConnection`, `deleteConnection`, `setFrontmatter` (description, cover). Not verified: whether `createRoute` can copy another route's stops in one operation, and how a story-wide reorder maps to `moveStop` per route.
- Not in the prototype and to be specified in this item: restricted scenes, linked (shared) sections on the map, keyboard arrow navigation, routes with conflicting order, drag to reorder, editing a route's audience and a detour's label, choosing the scene type when adding.

## Acceptance criteria

- A reader can tell, without leaving the story page, which scenes each route contains and how each route differs from the main route; no route is represented only by the shared cover.
- Pointing at or focusing a stop or a scene card shows that scene in the preview stage; no live media plays in a preview.
- Start begins the chosen route; after reading part of it in the same tab the button reads Continue and resumes there; nothing is stored for the account.
- Every stop, route choice and edit action is reachable and operable by keyboard, with state in text or icon, never by colour alone, in both themes (N11).
- A restricted scene shows neither title nor picture anywhere on the page, the rail or the ending.
- In Edit, adding and removing a stop, creating, duplicating, renaming, re-ranking and deleting a route, adding, renaming, moving and deleting a scene, adding and removing a detour and choosing the cover each save as one undoable studio operation, and each is available through `story_write`.
- The pilot story and a 40-scene fixture both render the page within the existing rendering budgets (N4).
