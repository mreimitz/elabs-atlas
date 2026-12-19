---
type: "Research Output"
title: "Stories rework plan: decisions, the Slides.com animation model mapped to Atlas, and work packages"
description: "The review of the story feature in the code and the running app, the product decisions that follow, a feature-by-feature map of the Slides.com slide and animation model against what Atlas has today, and nine work packages in order with acceptance criteria."
tags: ["research", "output", "RS-32"]
timestamp: "2026-12-19T15:21:53Z"
status: "review"
---

# Stories rework plan

Date: 2026-11-21. Repository at commit 8ad5c9d (main). Evidence: the code, the running app on
the local development port (a scratch story "UX review scratch" in the owner's Personal area),
and the screenshots in `.evidence/managed-e2e`. Nothing outside this topic folder was changed;
no gate was run. The design canvas for WP1 ("Atlas story view redesign": story page reading,
story page editing, playing a scene) lives outside the repository in the owner's Claude
artifacts.

## 1. Why

Verified in the running app and the code:

- A new slide's body cannot be filled in the visual editor (`textSlots()` skips empty regions,
  regions with a directive, and a missing title or subtitle). A layout change blanks the slide.
- The slash menu on a slide offers Bullet list and Numbered list only. No insert for picture,
  card, stat, diagram, box.
- The transition engine (`slide-motion.ts`: leave and enter layers, direction, zoom,
  auto-animate) never runs in a presentation: the player mounts each slide as a deck of one
  (`SlideView`), so a scene change is one 160 ms opacity fade (measured).
- Auto-animate pairs with the previous slide in source order (L-010), not the scene the
  presenter came from.
- No UI for transition, surface, hidden, auto-animate, builds (`reveal`, `only`, `animate`),
  box insert/delete, diagram beats. `setSlideHeader`, `insertBox`, `deleteBox` have no UI caller.
- Undo: Map and Page share an in-memory stack; Slides has none (Cmd+Z does nothing outside the
  text box).
- Story page in Edit: 49 controls in 9 heights and 9 visual styles; type jumps 48 px to 14 px;
  three numbering schemes; four steps from a scene card to editing its slide.

## 2. Product decisions

- D1 One **Play** button. Reader and presenter become one player with two layouts; presenter
  view is a toggle (S). The caret next to Play offers "with presenter view" and "rehearse".
- D2 One **route picker** with search (same control for 2 or 20 routes). The storyline draws the
  chosen route plus one comparison route, never all.
- D3 Views are **Story, Slides, Source**. Page and Map merge into Story; Split becomes a toggle
  inside Source.
- D4 The route map and the scene cards merge into one **storyline strip** (thumbnails over route
  lines). A scene's number is its position on the chosen route, everywhere.
- D5 One word: **Scene** (not stop, slide, scene by turns). "Storyline" for the strip.
- D6 Autosave plus one undo history for every view. No Save/Discard, no Confirm bar.
- D7 Every element has an identity: an id written at save for every directive (primitives
  included), a role for title and subtitle, its text for prose (identity contract).
- D8 Validation speaks to people ("Security detail has no body text yet", with an action), never
  "L-003, Line 47". Codes stay in Source.
- D9 Motion is governed by the Story design: named presets only (transitions, build effects,
  three speeds, three easings). No free durations, no custom CSS classes.

## 3. Slides.com "Slides & animation" mapped to Atlas

Source: the six articles of the Slides.com documentation category "Slides & animation" and the
pages they link (arranging slides, auto-slide, adding links, fragment styles).

### 3.1 Slide settings

- Slides.com: one panel per slide (shortcut) with a slide name for internal links, an
  auto-advance duration, slide and background transition chosen from thumbnails with hover
  preview and the deck default starred, and CSS classes for paying developers.
- Atlas today: the header already holds `transition`, `surface`, `hidden`, `uncounted`,
  `internal`, `auto-animate`, `footnote`, `artwork`; the id `{#s-…}` is stable. The Slide tab
  shows only Layout. No auto-advance.
- Decision: the scene inspector gets a **Scene** tab: Layout (thumbnails of the real template),
  Surface, Transition (thumbnails, hover preview, default starred), Visibility, Footnote. No
  typed slide name: links target the stable id and show the title. No classes (D9).
  Auto-advance: see 3.9.

### 3.2 Vertical slides and navigation modes

- Slides.com: optional detail nested under a main slide, added with a button below the canvas;
  Arrange mode drags slides in and out of stacks; three navigation modes (default, linear, grid).
- Atlas today: detours (explore connections with return), sections and named routes are a
  richer model. Gap: adding a detour is a separate tool on the Page or the Map, and the editor
  never shows detours next to their scene.
- Decision: keep the Atlas model, take the affordance. "Add detail scene" under the current
  scene creates the scene and its explore connection in one operation. The storyline strip shows
  a scene's detours as a stack beneath it. A route option "Play detours in line" is the linear
  mode (also what a PDF handout uses). Grid mode: not adopted.

### 3.3 Slide transitions

- Slides.com: deck-wide Transition and a separate Background transition in the Style sidebar,
  hover preview, per-slide override. Default is a slide.
- Atlas today: three levels exist in the source (design `stage.transition`, story
  `defaults.transition`, slide `transition=`), list `none, fade, slide, zoom` from the template.
  None is in the UI, non-slide scenes have no setting, and the engine does not run in the player.
- Decision: surface all three levels (Design area, story settings, scene inspector) with the
  same thumbnail picker. A transition belongs to any scene kind. The stage background stays
  still and cross-fades only when two scenes have different backgrounds. New default by meaning:
  continue moves forward, back reverses, explore zooms in, return zooms out; a connection may
  override it. Needs the persistent stage (WP4).

### 3.4 Auto-animate

- Slides.com: turned on per slide; the workflow is duplicate the slide, change the copy. Blocks
  match by text content (text, table, code), by source (image, video, iframe) and otherwise by a
  unique block name that copies and duplicates keep. Move, resize and restyle animate; line
  coordinates, text alignment and inline text size do not. Each block has duration, delay and
  easing, set from the block toolbar, where its name is shown.
- Atlas today: `auto-animate=true` matches only elements that have an id (boxes, embeds and
  content headings get one at save; primitives, title and text have none), moves them with
  translate plus non-uniform scale (text stretches, nothing restyles), has no per-element
  timing, no duplicate operation, pairs by source order, and never plays in the player.
- Decision: D7 gives every block the "unique name". Matching order: id, then identical text and
  type, then identical media source. New operations `duplicateScene` and `duplicateBlock` keep
  element ids; the UI offers Duplicate and "Duplicate and animate". Animated properties:
  position, size, fill and ink colour, opacity, type size; changed text cross-fades. Per-element
  speed, delay and easing from the design's presets (D9). Pairing follows the navigation edge
  actually taken; L-010 becomes a warning per connection. Stretch: match a slide box to a
  diagram node it references.

### 3.5 Fragments

- Slides.com: a Fragments mode (shortcut): click blocks to make them steps, a list for blocks
  that are hard to click, a number on each block, equal numbers appear together, hover controls
  to reorder, a style per fragment (fade in, fade and slide in, fade in temporarily, fade out),
  Clear fragments.
- Atlas today: the grammar is richer (`reveal=` and `only=` with open, range and list steps,
  `{.fragment}`, `:::incremental`, `animate=` appear, slide-up, grow) and has no UI. The editor
  always shows the last beat. No exit animation.
- Decision: a **Build** mode in the slide editor: click blocks to add them to the order,
  numbered badges on the canvas, a list with drag reorder and "with previous", per step an
  Effect (from the design) and a Behaviour (appears, appears then leaves, leaves) that writes
  the open or range step. Clear builds. A beat scrubber under the canvas previews every beat.
  The motion contract gains exit effects.

### 3.6 Hidden slides

- Slides.com: hide from settings, a shortcut, or the eye icon in Arrange mode; hidden slides
  stay editable and leave every viewer-facing output.
- Atlas today: `hidden` exists and is honoured (not presented, not numbered) but has no control.
  In a story with routes it duplicates route membership: hidden, not a stop, and optional stop
  are three ways to say nearly the same. I found no check for a hidden slide that is also a stop.
- Decision: one control, the eye, with three states per route: on the route, optional, off.
  "Hide everywhere" takes the scene off every route and keeps it as a backup scene. In stories
  with routes the `hidden` flag is migrated to "off every route" and retired; slides-only
  stories keep it behind the same control.

### 3.7 Arrange mode

- Slides.com: Esc opens an overview of the whole deck; drag to reorder or stack, Shift for a
  range, bulk remove and hide, hover actions, Done or Discard changes.
- Atlas today: the Map canvas and the outline (which has multi-pick) reorder; the Page has
  Earlier and Later buttons. No thumbnail overview.
- Decision: the storyline strip expands to a **grid** of all scenes grouped by section. Drag to
  reorder, Shift range select, bulk hide, remove and "add to route". Undo replaces Discard. This
  also answers the 40-scene case.

### 3.8 Links

- Slides.com: a whole block or selected words link to a website, a named slide (survives
  reordering) or a numbered slide.
- Atlas today: scene-level `goto` connections exist; I found no link from inside a slide to a
  scene.
- Decision: Link on any block or text with targets Scene, Detour, Atlas asset, Website. A link
  to a scene compiles to a goto connection, so it shows on the storyline. This makes clickable
  agenda and menu slides possible.

### 3.9 Auto-slide, loop, kiosk

- Slides.com: a deck default in seconds, a per-slide override, loop, a pause control, and a
  kiosk session that turns both on without changing the deck.
- Atlas today: none.
- Decision: "Autoplay" last (WP8, owner 2026-11-21): story default, per-scene override, loop,
  pause, for booth and lobby screens. Opt-in per session; nothing plays by itself otherwise.

## 4. Work packages, in order

Each package reaches MCP in the same item (operations in `story_write`, the guide, the skill),
as the project rules require.

- **WP0 Contracts and spikes (planning only).** Element-id contract; motion contract
  (transition list, meaning defaults, build effects with exits, timing presets); operation list
  (`duplicateScene`, `duplicateBlock`, `setBuild`, `setElementMotion`, `setSceneVisibility`,
  `linkElement`, `addDetailScene`); a spike that keeps one stage across two scenes and moves a
  shared element. Done when: fixtures exist for every operation and the spike plays in the
  running app.
- **WP1 Story page and one player.** The canvas: route picker, storyline strip with detour
  stacks and grid, one Play, scene inspector with one-click "Edit slide", visibility eye (3.6,
  3.7, 3.2). Done when: reading page has at most 8 controls besides thumbnails; type uses the
  ladder 32/20/16/14/13/12; a story with 20 routes and 40 scenes stays on one screen height plus
  horizontal scroll; scene card to slide editor is one click.
- **WP2 Slide editor shell.** Filmstrip, insert menu (text, picture, card and the other design
  primitives, diagram, box), a placeholder in every empty region, layout thumbnails, one undo,
  human validation, Scene tab (3.1). Done when: a new slide can be filled and a layout changed
  without opening Source; Cmd+Z works everywhere.
- **WP3 Object model.** Ids on every block at save, duplicate operations, element-level
  operations (3.4 first half). Done when: saving twice changes no id; duplicate keeps ids;
  byte-diff fixtures pass.
- **WP4 Motion in the player.** Persistent stage, transitions for every scene kind, meaning
  defaults, direction, reduced motion (3.3). Done when: a leave and an enter layer are measured
  during a scene change; back plays the reverse.
- **WP5 Builds.** Build mode, beat scrubber, exit effects (3.5). Done when: build order can be
  made, reordered and cleared by clicking; the written source matches the fixtures.
- **WP6 Auto-animate v2.** Matching rules, style interpolation, timing presets, "Duplicate and
  animate", pairing on the navigation edge (3.4). Done when: duplicate, move and recolour a box,
  then Play shows it moving and recolouring on continue, back and after a detour.
- **WP7 Links** (3.8). **WP8 Autoplay and remote audience** (3.9).

## 5. Not adopted

Custom CSS classes per slide, free durations and easing curves, typed slide names, grid
navigation mode.

## 6. Owner decisions of 2026-11-21

1. The `hidden` flag is retired in favour of route membership (3.6): confirmed.
2. Motion comes from named presets of the Story design, no free values (D9): accepted on the
   product owner's recommendation.
3. Autoplay stays last (WP8): confirmed.
4. One player for reading and presenting (D1): proposed in the session after the owner asked why
   the page had both Start and Present; not objected to. It is the largest engineering change in
   WP1 and is confirmed again when WP1 is allocated.

## 7. Next steps

1. Done 2026-11-21: the contracts for [element identity](2026-11-21-contract-element-identity.md),
   [motion](2026-11-21-contract-motion.md) and [operations](2026-11-21-contract-operations.md),
   with fixtures in `tests/fixtures/stories-rework/`.
2. Done in part: [the spike](2026-11-21-stage-spike.md) ran in Chromium outside Atlas (15 of 15
   checks); its port into the player is the first milestone of WP4.
3. Roadmap items per work package, allocated by the planning tool once the owner approves the
   allocation. They overlap DG-361 (story page), DG-225 (editors), DG-293 (studio, blocked) and
   DG-291 (present mode); each new item states what it takes over from those.

# Citations

- Shipped code: `src/story-editor/slot-layer.tsx` (`textSlots`), `src/story-editor/slides-pane.tsx`,
  `src/story-editor/slide-tab-sections.tsx`, `src/story-player/slide/slide-view.tsx`
  (`SlideStage`, `SlideView`, `measureAutoAnimate`), `src/story-player/slide/slide-motion.ts`,
  `src/story-player/slide/slide-adapter.ts`, `src/story-player/chrome/scene-transition.ts`,
  `src/story-player/slide/slide-deck.ts`, `src/story-player/slide/slide-steps.ts`,
  `src/story-studio/studio-store.ts`, `src/story/slide-source-edit.ts`,
  `src/spec/story-ops/slide-ops.ts`, `server/managed/story-compile.mjs` (L-010, `BUILD_KEYS`),
  `server/managed/story-envelope.mjs` (hidden slides), `server/managed/mcp/story-guide.mjs`,
  `src/story-player/present/channel.ts`.
- Running app, 2026-11-21, 1440 by 900, light theme: the walk through Create, Page, Map, Slides,
  Split, reader and Present; the measured scene change (one 160 ms opacity animation, no leave
  layer); the control and type-size count of the story page in Edit.
- Slides.com documentation, category "Slides & animation", read 2026-11-21: slide settings,
  vertical slides, slide transitions, auto-animate, fragments, hidden slides, and the linked
  pages arranging slides, auto-slide, adding links and the fragment styles announcement
  (slides.com/docs and slides.com/news).
- reveal.js documentation (auto-animate, overview, scroll view, speaker view, multiplex), Slidev
  guide (animations), Prezi support pages (structure, zoom), read 2026-11-21.
- Related items: [DG-361](../../../Roadmap/completed/DG-361-story-page-route-map/item.md),
  [DG-225](../../../Roadmap/completed/DG-225-editors-source-split-and/item.md),
  [DG-293](../../../Roadmap/completed/DG-293-story-studio/item.md),
  [DG-291](../../../Roadmap/completed/DG-291-present-mode/item.md),
  [RS-18](../../RS-18-presentation-asset-governed-slide/topic.md),
  [RS-26](../../RS-26-story-platform-investigations/topic.md).
