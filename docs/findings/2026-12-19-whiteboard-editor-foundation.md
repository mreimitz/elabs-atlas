# Whiteboard editor foundation, desktop baseline and planted regressions (2026-12-19)

**Verdict: the whiteboard editor stands on its own SVG scene layer (candidate B of DG-532), not
on the flow canvas the study used (candidate A). On the representative board it meets every
desktop threshold fixed on 2026-12-07, and each of the three planted regressions turns its check
red and passes again without the plant.** The desktop thresholds stay as fixed: feedback p95 at
most 50 ms, frame interval p95 at most 20 ms, cold open p95 at most 2 s on a production build.
The tablet rows and the stress board move to DG-544 (owner decision 2026-12-05).

## Foundation

| Candidate | Where | Measured | Outcome |
| --- | --- | --- | --- |
| A: board on the flow canvas | the study, `src/whiteboard-study/board-flow.tsx` (c4b01c976f) | feedback p95 about 104 ms on drag start and about 95 ms on create (249 ms on the stress board); frame interval 16.8 ms; under load (DG-534 log, "Latency verdict") | rejected: feedback over 50 ms |
| B: own scene layer | `src/whiteboard/`: the read view's SVG scene (`scene.ts`, `whiteboard-view.tsx`, 3076cec0cb, DG-533) and the editor on it (`src/whiteboard/editor/`, 11b5164a52, DG-534) | see the baseline below | chosen: every threshold met |
| C: embeddable sketch editor | not built | none | not needed |

- The shipped editor does not use the flow canvas. At 7a105d1752 no file in `src/whiteboard/`
  imports `@xyflow/react` or `src/compat/flow`; the board is one `<svg>` with a `<g>` per object
  (`src/whiteboard/whiteboard-view.tsx`). Only `src/whiteboard-study/` imports the flow canvas.
- The study's profile found why A missed feedback: every object re-rendered when the selection or
  the tool changed, and per-object toolbars inside the board restyled all of it. The fixes the
  verdict required (per-object store subscriptions, one selection overlay outside the object
  layer, stable handlers, connector ends from the model, no synchronous focus during feedback)
  were built into B, not tried on A.
- Deviation from the item: DG-532 said B is compared only after focused fixes leave A with
  recurring failures. No such round ran on A. The read view was built on its own SVG scene in
  DG-533, and the editor in DG-534 was built on it after the latency verdict. This finding records
  that choice after the fact. Its evidence is that A missed the feedback threshold and B meets
  every threshold on the same board, harness and targets.

## Desktop baseline

**Baseline: pending the night run of 2026-12-19.** The baseline is the night run on the
representative and stress boards, light and dark. Its measured part must stay below load 12;
the build and the server start before that part do not count (`--load-limit 12`). It is entered
here when it reports.

Device and method for every run below:
- Apple M4 Max, macOS (the owner's development Mac).
- Chromium 153.0.8010.12 (Playwright, headless), 1440x900, 60 Hz.
- Production build of commit 7a105d1752.
- Emulated round trip 50 ms (measured 59.8 ms), CPU unthrottled.
- 40 cold opens, 5 gesture runs of at least 200 frames, and 50 feedback samples per action.

Supporting evidence, machine in use, load peaked at 30.6. This day run is not the baseline: its
load started at 11.93 and peaked at 30.6 between 17:11 and 17:14, while eight sessions worked.

- Representative board, light and dark (17:07 to 17:20): 30 of 30 checks pass.
  - Cold open p95: 1,130.7 ms for the editor and 1,013.2 ms for the view.
  - Frame interval p95: 16.7 to 16.8 ms for pan, zoom, drag, marquee, resize, hover and ink.
  - Feedback p95: 31.2 to 33.9 ms for select, key move, drag begin, create, type and ink.

## Planted regressions

Each plant ran on the representative board in light mode. Its clean run is in the same session,
with the same arguments. All runs started below load 12, and the harness marks all of them as
loaded.

- Clean control, 17:26 to 17:33: 7 of 7 pass. Open p95 1,077.8 ms (editor) and 969 ms (view);
  frame interval 16.7 ms; feedback 31.6 to 34.3 ms.
- 100 ms of work per pointer or key event (`--plant busy100`), 17:38 to 17:46: 5 of 5 fail.
  ```text
  FAIL frame interval pan representative-v2 light zoom 1: p95 100.1ms (target 20ms), n=373
  FAIL frame interval drag representative-v2 light zoom 1: p95 100ms (target 20ms), n=431
  FAIL feedback select representative-v2 light: p95 224.7ms (target 50ms), n=50
  FAIL feedback drag-begin representative-v2 light: p95 126.6ms (target 50ms), n=50
  FAIL feedback create representative-v2 light: p95 259.7ms (target 50ms), n=50
  ```
- 1.5 s delay on the documents read (`--delay GET:/api/v1/documents:1500`), 17:49 to 17:56: 2 of
  2 fail. Without the delay, the clean control passed.
  ```text
  FAIL open cold view representative-v2 light: p95 3932.3ms (target 2000ms), n=40
  FAIL open cold editor representative-v2 light: p95 4045.2ms (target 2000ms), n=40
  ```
- A 1-board-unit offset in the study's snap resolver (`whiteboard-study-browser.mjs --modes s4
  --plant snap-offset`), 17:56 to 17:58: 36 of 36 placement assertions fail. Without it (17:59 to
  18:00), "ALL PASS".
  ```text
  FAIL S4 edge x<0 at 25%: released X equals the target X (-240, left edge on n2's left edge): released -239
  FAIL S4 gap x>0 at 400%: displayed gap equals the released gap: shown 112 released 113 expected 112
  36 FAILED
  ```
  The snap plant is the study's, as the item defines it. The editor's snapping (DG-545) is held by
  its resolver's unit tests and the precision walk.

## Not covered

- The tablet rows: stylus latency, touch gestures and the tablet thresholds. They move to DG-544
  as a launch gate (owner decision 2026-12-05).
- The stress board's thresholds stay open in DG-544.
- WebKit, Firefox, a headed browser and a CPU slowdown of 4.

Evidence (machine-local, git-ignored): `.local/evidence/DG-532/` holds the harness JSON of every
run, the server logs, and the load samples taken every 30 s.
