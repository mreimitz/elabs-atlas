---
type: "Roadmap Item"
title: "Whiteboard editor study and foundation decision"
description: "Prove on a named desktop and a named physical tablet, through the hosted app, that Atlas can deliver fast, precise and recoverable board editing, and record the editor foundation the later slices build on, with release thresholds set from the measured evidence."
tags: ["roadmap", "DG-532"]
timestamp: "2026-12-20T09:52:04Z"
status: "active"
milestone: "R2-C"
mcp: "n/a: interaction study and foundation decision, no hosted behavior ships"
---

# Whiteboard editor study and foundation decision

## Goal

Prove on a named desktop and a named physical tablet, through the hosted app, that Atlas can deliver fast, precise and recoverable board editing, and record the editor foundation the later slices build on, with release thresholds set from the measured evidence.

## Why it matters

Every later Whiteboard slice inherits the editor foundation. The research proposes starting on Atlas's own canvas primitives and comparing an alternative only if focused fixes cannot clear recurring failures; the budgets in the editor launch criteria are starting targets until device and network evidence fixes them.

## Milestones

- [ ] Study build in hosted dev mode covers a pen stroke and erase, two preview types, a frame, keyboard interaction, image drop and paste, snapping and resize at 25%, 100% and 400% zoom, both themes, Add connected item, Paste as stickies, Tidy selection and three stops inside the Story stage
- [ ] Baseline recorded on a named 60 Hz desktop and a named physical tablet: device, browser, viewport, refresh rate, revision, network, repetitions, traces
- [ ] Foundation decision recorded with the evidence; an alternative is compared on the same fixture only if focused fixes leave recurring failures
- [ ] Release thresholds fixed from the evidence and written into the launch acceptance item
- [ ] Planted delay and planted placement regression each make their check fail

## Scope

- A study build behind a development-only flag in hosted dev mode (`pnpm dev`); no route, kind or contract ships from this item. The build stores its boards as plain documents of an existing kind or in memory behind the flag; it does not register the `whiteboard` kind ([DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md) does).
- Code finding that shapes the study (checked 2026-12-05): Atlas has no free-form canvas today. Its only canvas is the diagram canvas on `@xyflow/react` 12.11.1 (through `src/compat/flow/index.ts`), which is node-and-edge based and has no snapping (`HelperLines` of the flow package is exported but unused). The nearest free-form parts are the slide rectangle editor (`src/story-editor/rect-layer.tsx`, `src/story-editor/snap-lines.tsx`, `src/story/slide-snap.ts` with an 8 px snap), the freehand feedback pen (`src/feedback/marks.ts`, `src/feedback/feedback-overlay.tsx`) and the seeded sketch-line maths (`src/comments/marks/rough.ts`). No ink, sketch-render or canvas library is installed.
- Candidates, compared on the same two fixtures and the same script:
  - **A (first):** a board surface on the existing flow canvas: objects as nodes, connectors as edges, frames and layouts as parent nodes, an ink layer above the viewport, snapping from `slide-snap.ts` generalized to board units.
  - **B (only if A leaves recurring failures after focused fixes):** an own scene layer (SVG or 2D canvas) that reuses `rect-layer.tsx` move and resize, `slide-snap.ts` and `rough.ts`, with the flow canvas used only inside diagram tiles.
  - **C (only if A and B both fail):** an embeddable open-source sketch editor. A canvas SDK whose production license keys would bind self-hosting operators is not a candidate unless the owner decides otherwise.
- The study honours the model invariants listed in [DG-533](/Roadmap/completed/DG-533-whiteboard-asset-kind/item.md) ("Model invariants"). If the evidence shows an invariant cannot hold (for example board-unit coordinates or stable IDs under the chosen foundation), the study records it in its finding and DG-533's log before DG-533 freezes its schema milestone.

### Fixtures: how they are made and versioned

- Generator: `scripts/tests/fixtures/whiteboard-boards.mjs`, a seeded generator in the style of `scripts/tests/fixtures/random-process.mjs` (mulberry32 `rng(seed)`); seeds are constants in the file (`representative` seed 40, `stress` seed 41).
- Output, checked in: `tests/fixtures/whiteboards/representative-v2.yaml` and `stress-v2.yaml`. The version is the file suffix; a change to the generator or the dialect writes `-v2` and keeps `-v1` until no test reads it. A unit test regenerates each file from its seed and compares bytes, so a silent generator change fails.
- `representative-v1`: 100 objects (40 stickies, 20 shapes, 15 text, 15 connectors with bindings, 4 frames, 2 groups, 4 ink strokes), 20 governed placements (8 diagram, 6 document excerpt, 4 image, 2 Story cover), 8 walkthrough steps, coordinates on both sides of the origin.
- `stress-v1`: 500 objects, 50 images, 80 connectors, 10 groups, mixed Clean and Sketch styles, 3 nested frames.
- Until DG-533 lands the fixture is written in the draft source shape of RS-40; DG-533 converts it once and the byte test pins the result.

### Harness: what measures what

| Event | Harness | Start and end marks |
| --- | --- | --- |
| Board open | `scripts/load-managed.mjs` for the read route (HTTP p95 per route, `--inject-delay` to plant a regression) and a new browser script `scripts/tests/whiteboard-timing.mjs`, modelled on `scripts/tests/story-present-timing.mjs`, for navigation start to first interactive frame | `performance.mark` at route change and at the first frame in which select works |
| Frame interval during pan, zoom, drag, marquee, resize, stroke | `whiteboard-timing.mjs`: `requestAnimationFrame` gaps and long tasks, the method `craftProofWalk` step A19 already uses in `scripts/tests/managed-e2e-browser.mjs` | first to last pointer move of a scripted gesture |
| Input to first visible feedback | `whiteboard-timing.mjs`: timestamp of the dispatched pointer or key event to the next frame whose DOM or canvas differs | per discrete action |
| Stylus latency on the tablet | manual run on the physical tablet, 240 fps camera recording, frame count between pen tip and ink | owner device session |

- `load-managed.mjs` is HTTP only and cannot see frames; `docs/testing.md` says browser responsiveness is not covered. The earlier wording that it is "the timing harness" was wrong and is corrected here.
- Network: the 50 ms round trip is emulated in the browser script with the browser's network-conditions control (25 ms each way); local Docker PostgreSQL adds no latency of its own. Tablet runs record the real measured round trip instead.
- CPU: desktop numbers are taken unthrottled and again with `ATLAS_E2E_CPU_SLOWDOWN=4`.
- Repetitions (proposal): each scripted gesture runs 5 times per fixture, theme and zoom level with at least 200 frames per run; p95 is nearest-rank over the pooled frames and the worst single run is reported beside it. Board open: 40 cold opens per device and fixture. Discrete feedback: 50 samples per action. A percentile from fewer samples is reported as "not enough samples", never as a pass.
- Planted regressions: (1) a 100 ms busy-wait in the gesture handler behind the study flag must turn the frame-interval and feedback checks red; (2) a 1-board-unit offset in the snap resolver must turn the placement check red; (3) `--inject-delay GET:/api/v1/documents:1500` must turn the open check red. Each is removed and the check re-run green in the same session; the finding quotes both outputs.

## Dependencies

- None; can start now.

## Affected interfaces

- Study surface (new, behind the flag): mounts in the document view beside the diagram canvas; reads `src/compat/flow/index.ts`, `src/story-editor/rect-layer.tsx`, `src/story-editor/snap-lines.tsx`, `src/story/slide-snap.ts`, `src/feedback/marks.ts`, `src/comments/marks/rough.ts`. None of these is changed for other callers; the study copies or wraps them.
- `src/chrome/canvas-navigation.tsx` (`CanvasNavigation`, minimap and zoom): bound to the flow canvas; usable as is only by candidate A. Callers `canvas-pane.tsx` and `visual-canvas-pane.tsx` must keep working.
- `src/shell/asset-bar.tsx` (`AssetBar`, slot-based, written for "any asset kind added later"): the study's tool row uses its slots unchanged.
- `src/interaction/context-menu.tsx` (`CanvasContextMenu`, `registerContextAction` in `context-actions.ts`): written for the diagram canvas; the study registers board actions and records what had to be generalized.
- `src/story-player/adapter.ts` (`SceneAdapter`, line 215) and `src/story-player/adapters/canvas-scene.tsx` (one beat per walkthrough step, viewport capture): the three stops inside the Story stage use a throwaway adapter behind the flag; `sceneFactories` in `src/story-player/page/adapter-registry.ts` is not changed on main.
- `scripts/load-managed.mjs` (open-route latency only), new `scripts/tests/whiteboard-timing.mjs`, new `scripts/tests/fixtures/whiteboard-boards.mjs`, new `tests/fixtures/whiteboards/`.
- Evidence: `docs/findings/` (study observations with traces); the item-to-visual map stays in ignored local evidence.

## Ownership

experience-engineer for the study build; the primary agent records the decision. The device run on a physical tablet and the paired task sessions need the owner.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Run the interaction study before choosing the production editor foundation (RS-40 sequence step 1).
- Performance values in the launch criteria are starting targets; thresholds are fixed only after device and network evidence.
- Desktop thresholds for the first release: feedback p95 at most 50 ms, frame interval p95 at most 20 ms, and cold open p95 at most 2 s on a production build, on the representative board and the owner's Mac (product call 2026-12-07, elabs-atlas-4b, the session that sets the repository order). The tablet thresholds and the stress board stay open.

- The desktop reference device is the owner's development Mac, the machine the hosted walk runs on today; its model, display refresh rate and browser version are recorded with the baseline. The reference tablet is the owner's Android tablet; its model, Android and browser version, display refresh rate and pen are recorded with the baseline. The pen rows need a pen that tablet supports; if it has none, they stay unproven and the item says so. (owner 2026-12-05)
- The tablet has a supported pen, and the owner runs the tablet session (S8 and the tablet half of S2) in the week of 2026-12-07 once the study build is ready (owner 2026-12-05).
- If the tablet session is the only open step when everything else is met, this item retires on the desktop evidence and the tablet rows move to [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md) as a launch gate, so the launch still waits for them; board editing ([DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md)) does not (owner 2026-12-05).

## Proposed defaults

- Initial targets: open ≤ 2 s p95 at a documented 50 ms round trip; frame interval ≤ 20 ms p95 (representative) and ≤ 33 ms p95 (stress) during gestures on 60 Hz targets; input to first visible feedback ≤ 50 ms p95.
- Snap capture 8 px and release 12 px in screen space; grid 16 board units; image placement cap 480×360 board units (RS-40 media and precision output).

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| S1 | `representative-v2`, `stress-v2` | Author, hosted dev mode | Regenerate both fixtures from their seeds | Bytes equal the checked-in files | Unit (`scripts/tests/whiteboard-fixtures.test.mjs`) |
| S2 | both | Author | Open each board 40 times cold at the emulated 50 ms round trip | The finding lists device, browser, viewport, refresh rate, commit, round trip, repetitions and trace file for every percentile | `whiteboard-timing.mjs` output attached to the finding |
| S3 | `representative-v1` | Author | Select, type into a sticky and begin a drag while 20 previews are held unresolved by a routed delay | Each action gives visible feedback within the feedback target; no preview request blocks it | Browser script, recorded |
| S4 | `wb-small` | Author | Drag an object to an edge, centre and equal-gap target at 25%, 100% and 400% zoom, at x<0 and x>0 | Released coordinates equal the displayed target exactly; typing the same numbers gives the same geometry | Unit (resolver) and browser script |
| S5 | both | Author | Run the three planted regressions | Each named check fails with the plant and passes without it | Outputs quoted in the finding |
| S6 | `wb-small` | Author | Injected failed upload (routed 500), failed save (routed 500 with the `x-atlas-walk-routed` header), stale save (second tab saves first, 412), lost acknowledgement (request reaches the server, response aborted) | Each shows its message and a recovery choice; after recovery and reload the board holds every edit once | Browser script; counts compared with the revision read back |
| S7 | `representative-v1` | Author, keyboard only | Create, select, move, resize, connect and delete with the keyboard map of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md) | Every step is possible; focus is always visible | Browser script |
| S8 | `representative-v1` | Author on the named tablet | Pen stroke, erase, pinch zoom, two-finger pan, drag, image drop | Camera recording shows ink within the stylus target; no gesture is mistaken for another in 20 tries each | Owner device session, notes in the finding |
| S9 | both, Light and Dark | Author | Repeat S2 to S4 in the other theme | Same pass criteria | Browser script |
| S10 | n/a | primary agent | Record the decision | One finding names the foundation, the rejected candidates with their failing checks, and the fixed thresholds; [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md) is updated with them | Finding in `docs/findings/`, DG-544 log entry |

- Fail: any target missed without a recorded cause and either a fix or an owner-accepted threshold.
- Permission, stale-revision and duplicate checks for shipped surfaces are not this item's: nothing ships. S6 proves only that the chosen foundation can keep edits through each failure.

Proof needed: browser script and traces (desktop), real touch and pen (tablet, owner), unit test for the fixtures, finding note with evidence. No DB or MCP proof: nothing hosted ships.

## Interaction specification

The study implements the specification of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md) (states, keyboard map, pointer, touch and stylus rules) and of [DG-545](/Roadmap/completed/DG-545-whiteboard-precision-line-styles/item.md) (snapping and guides) far enough to measure them, and reports where the chosen foundation cannot meet a line of either. It adds nothing of its own. A line it changes is changed in those items, with a log entry, before the foundation decision is recorded.

## Visual states

- Editor shell in Light and Dark (mock: editor-light, editor-dark): the Atlas shell with the Explorer on the left and the board's row highlighted; a tool row under the breadcrumb (Select, Hand, Sticky, Text, Shape, Connector, Pen, Layout and Frame, then "Image" and "Add Atlas asset", then paste, undo and redo); a dotted canvas with titled frames; a right panel with Outline and Walkthrough tabs above Properties; zoom control (fit, minus, percentage, plus) at the bottom right.
- Tablet editor (mock: tablet-editor): no Explorer; the tool row becomes a bottom dock with 44 px targets; the right panel stays; a floating bar sits next to the selection.
- The first-pass text said "tool rail on the left"; the mocks and the interaction concept put the tools in a top row on desktop and a bottom dock on tablet, and that is what the study builds.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [editor launch acceptance](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md), [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [media and precision](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-media-and-precision.md)
