---
type: "Research Note"
title: "RS-26 study 5: diagram walkthrough steps as the beats of a diagram scene"
description: "A browser probe mounts the shipped CanvasPane in a 1280x720 stage with a walkthrough fixture and drives the walkthrough store from an outside controller; beats, camera, callouts, hash writes, key ownership and lens switches measured in Chromium. Steps map one to one onto beats, but neither existing pane mode gives the scene state, so DG-290 adds one scene-context prop."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-12-02T05:29:39Z"
status: "final"
---

# RS-26 study 5: diagram walkthrough steps as the beats of a diagram scene

**Question** (study plan, study 5): are the dialect-v1 walkthrough steps (`story.steps`,
`src/story/`) the beats of a diagram scene, and what does `CanvasPane` need so it can be hosted
full-stage inside a story scene whose controller owns Next, Previous and Return?

**Compared**:

- (a) host `CanvasPane` with `presenting` (the DG-18 present mode) and drive the walkthrough store;
- (b) host it with `canvasOnly` (the figure preview mode) and let the adapter draw caption and
  callouts itself;
- (c) pre-rendered per-step frames, as the DG-138 `::story` figure does
  (`src/managed/figures/story-figure.tsx`, store-free);
- (d) host it with one new scene-context prop that keeps the beat content and hands navigation
  to the controller.

## Set-up

- **Machine**: Apple M4 Max, 64 GB, macOS 26.7, Node v22.22.0.
- **Browser**: Chromium 153.0.8010.12 (`@playwright/test` 1.63.0), stage 1280×720, page served
  by a throwaway Vite server on `http://127.0.0.1:5293/` (no `pnpm dev`, no database).
- **Fixture**: [scene-walkthrough.yaml](../../../../tests/fixtures/stories/scene-walkthrough.yaml):
  six nodes, six flows, four steps with authored ids `st-ways`, `st-app`, `st-asst`,
  `st-engine`, callouts on three steps, no catalog references.
- **Probe**: [study-5 scene probe](../outputs/2026-11-06-study-5-scene-probe.mjs) with its
  [browser entry](../outputs/2026-11-06-study-5-scene-probe-entry.tsx). It loads the fixture
  as managed document `atlas:managed:0b6a3c2e-…`, mounts the shipped `CanvasPane`, exposes an
  outside controller (`storyActions.go`, `end`, `lensActions.setLens`) and records, per beat,
  the store index, the viewport transform, lit and dimmed nodes (`data-dimmed`), callout pins,
  the pane's story bar, every `history` write and every `hashchange`.
- **Scenarios**: the story's own route `#m/doc/<story>` with `presenting`; the same with
  `canvasOnly`; the diagram's own route `#m/doc/<diagram>` with `presenting`, for contrast.
  Run: `node planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-5-scene-probe.mjs`
  (exit 0, no page errors).

## Contract trace

| Concern        | Where                                                                            | What it does in a scene                                                                                                                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Step state     | `src/story/story-store.ts:49` (`bind`), `:74` (`go`), `:116` (`end`)             | Module-level singleton; one walkthrough at a time; `go(i)` sets index, camera and lit set.                                                                                                                                                                     |
| Step URL write | `src/story/story-store.ts:34–47` (`shareStep`)                                   | Writes `&step=n` with `replaceState`, only when the route is the diagram's own document route without `into`.                                                                                                                                                  |
| Session end    | `src/story/use-story-session.ts:23–34`                                           | Ends the walkthrough when the route is not this diagram's document route or the lens is not technical. On a story route the walkthrough is "unavailable" from mount; `go` still works only because the effect does not re-run until the route or lens changes. |
| Hash listener  | `src/story/use-story-session.ts:35–54`                                           | On any `hashchange` to another path, to a hash without `step`, or to `lens=visual`, ends the walkthrough.                                                                                                                                                      |
| Keys           | `src/story/story-bar.tsx:47` (`handleStoryKey`), `:147` (capture listener)       | Takes ArrowLeft/Right, PageUp/Down, Home, End, Space and Escape on the window, capture phase, whenever a step is active.                                                                                                                                       |
| Chrome         | `src/interaction/canvas-overlays.tsx:44–47`                                      | `canvasOnly` hides the comment marks, the story bar and the figure return control.                                                                                                                                                                             |
| Beat content   | `src/panes/canvas-pane.tsx:1545–1546`                                            | `StoryNodeMarkers` and `StoryCallouts` render only without `canvasOnly`.                                                                                                                                                                                       |
| Props          | `src/panes/canvas-pane.tsx:266–277`                                              | Only `presenting` and `canvasOnly`; the lens lock is internal.                                                                                                                                                                                                 |
| Camera         | `src/story/use-story-camera.ts:51–78`                                            | Active only in the technical lens at position 0.                                                                                                                                                                                                               |
| Lens URL write | `src/shell/lens-store.ts:193–197`                                                | `setLens` rewrites the current hash with `&lens=visual` by `replaceState`.                                                                                                                                                                                     |
| Dimming        | `src/interaction/use-canvas-interaction.ts:20`                                   | `data-dimmed` on non-lit nodes.                                                                                                                                                                                                                                |
| Step ids       | `src/story/resolve-story.ts:212`; `src/managed/figures/story-figure-model.ts:37` | Resolved steps are `story:N`; the authored `id` is read separately (`authoredIds`).                                                                                                                                                                            |

## Results

1. **Steps are beats, one to one.** In all three scenarios each `go(i)` lit exactly that step's
   `nodeIds` and dimmed the rest: [user, app, assistant], [user, app, gateway],
   [user, assistant, gateway], [gateway, engine, store]. The camera moved on every beat (for
   example `translate(510.5px, 229px) scale(1.25)` on beat 2 with `presenting`).
2. **`presenting` keeps the beat content and the pane's chrome.** Callout pin `a` shows on
   beats 2 to 4, and so do the pane's story bar ("Step 2 of 4 The app path…"), the step player,
   title block, legend and navigation: a second set of controls beside the controller's.
3. **`canvasOnly` loses the beat content.** Dimming and camera work, but there are no callouts,
   no node markers, no caption, no story bar and no legend.
4. **Key ownership.** With `presenting`, ArrowRight on beat 2 was taken by the story bar's
   capture handler (`defaultPrevented: true`, index 1→2) before the controller saw it. With
   `canvasOnly` the key was not taken (index stayed 1, `defaultPrevented: false`).
5. **URL writes.** On the story route the four beats made 0 history writes (`shareStep` sees a
   foreign path). On the diagram's own route each beat wrote `&step=n`.
6. **A controller hash write ends the walkthrough.** Setting `location.hash` to
   `#m/doc/<id>&scene=sc-diagram&beat=3` on beat 3 set the index to `null` in every scenario
   (the "Hash listener" row of the trace). A `replaceState` write does not fire
   `hashchange`; Back and Forward do.
7. **A lens switch ends the walkthrough and writes the URL.** Switching to visual on beat 2 set
   the index to `null`; switching back to technical did not restore it; the switch wrote
   `&lens=visual` into the story's own URL.
8. Option (c) was not built: a per-step frame has no pan or zoom, which DG-290 acceptance
   criterion 2 requires inside the canvas.

## Decision

DG-290 hosts the shipped `CanvasPane` with the diagram's `story.steps` as its beats, one beat
per step (the step's lit set, dimming, camera, node markers and callouts, the beat id taken
from the step's authored `id`), driven through `storyActions.go`; the story controller owns
Next, Previous and Return; because neither `presenting` (keeps the pane's story bar, its
capture-phase keys, title block, legend and navigation) nor `canvasOnly` (also drops callouts
and markers) gives that state, `CanvasPane` gains one scene-context prop that hides the story
bar, step player, title block, legend and navigation, keeps markers and callouts, turns off
the pane's step keys, its `&step` writes and its hash listener, and locks the lens to
technical while beats run so a lens change can neither end the walkthrough nor write the URL;
the illustration adapter follows the same path.

**Consequence**: DG-290's module note "`src/panes/canvas-pane.tsx` gains no new props unless
study 5 proves the presenting layout needs one" is met by result rows 2 to 7: one prop is
needed. The caption text comes from the step's `title` and `text`, rendered by the scene's
control strip, not by the pane.

**What would change it**: a decision that diagram scenes show the pane's own story bar as their
navigation (then option (a), with the controller yielding the keys while a diagram scene is
active), or a separate walkthrough store per scene instead of the singleton.

**Not verified**: the illustration adapter (DG-174 steps) was not probed; Safari and Firefox;
a phone viewport; the hosted app (`pnpm dev`) and a real story document; Back and Forward
through the browser history; the cost of the scene prop.

# Citations

- [Study plan, study 5](../outputs/2026-10-31-study-plan.md) — question, alternatives, decision template.
- [DG-290 item](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md) — diagram adapter scope, module boundaries, acceptance criteria 1 and 2.
- [Study 5 probe](../outputs/2026-11-06-study-5-scene-probe.mjs) and [entry](../outputs/2026-11-06-study-5-scene-probe-entry.tsx) — the measurements above.
- [scene-walkthrough.yaml](../../../../tests/fixtures/stories/scene-walkthrough.yaml) — the fixture.
- [story-store.ts](../../../../src/story/story-store.ts), [use-story-session.ts](../../../../src/story/use-story-session.ts), [story-bar.tsx](../../../../src/story/story-bar.tsx), [use-story-camera.ts](../../../../src/story/use-story-camera.ts), [resolve-story.ts](../../../../src/story/resolve-story.ts) — the walkthrough contract.
- [canvas-pane.tsx](../../../../src/panes/canvas-pane.tsx), [canvas-overlays.tsx](../../../../src/interaction/canvas-overlays.tsx), [use-canvas-interaction.ts](../../../../src/interaction/use-canvas-interaction.ts), [lens-store.ts](../../../../src/shell/lens-store.ts) — the pane and lens.
- [story-figure-model.ts](../../../../src/managed/figures/story-figure-model.ts), [story-figure.tsx](../../../../src/managed/figures/story-figure.tsx) — option (c) and the authored step ids.
- [dialect-v1.md](../../../../docs/dialect-v1.md) — `story.steps` grammar.
