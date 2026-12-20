# Whiteboard launch timing on the desktop (2026-12-20)

**Verdict: on the owner's development Mac, the editor meets every desktop threshold for opening,
smoothness and feedback, on both the representative board (100 objects) and the stress board
(500 objects, 50 images).** The worst result is the stress board's create feedback, at a p95 of
78.7 ms against a 100 ms limit. No frame interval is above 16.8 ms, and no long task was seen.

This is DG-544's acceptance row G1. The tablet half of the milestone (G2) moved to DG-456: the
owner's first tablet run sets its thresholds.

## Thresholds

| Board | Cold open p95 | Frame interval p95 | Feedback p95 | Source |
| --- | --- | --- | --- | --- |
| `representative-v2` | 2000 ms | 20 ms | 50 ms | Product call 2026-12-07 |
| `stress-v2` | 4000 ms | 33 ms | 100 ms | Supervisor product call 2026-12-19, Q1 |

## Method

- Harness `scripts/tests/whiteboard-timing.mjs`, editor surface, Light, zoom 1, production build,
  Chromium 153 headless (Playwright), no CPU slowdown, traces kept.
- Samples per board: 40 cold opens of the view and of the editor; 5 runs of at least 200 frames
  for each of pan, zoom, drag, marquee, resize, hover and ink; 50 samples for each discrete action
  (select, key-move, drag-begin, create, type, ink).
- The night run: the supervisor's proof run on main `fb501e216`, 2026-12-20 from 04:45 UTC, in
  the night window.
- The stress rerun: on main `a9e320cba` plus the harness fix `3ea42efc9`, 2026-12-20 from 08:42 local, load
  11.13 rising to 13.18 (the harness marks it a loaded run), in a daytime bench slot (supervisor decision 2026-12-20). It ran because the night
  stress run measured no marquee frames. The stress board fills the editor's view, and on the
  editor surface the harness found no empty point to start a marquee from. The fix starts the
  marquee past the board's corner, as the study surface already did. It changes no product code.
- JSON and traces in `.local/evidence/DG-544/` of the run's worktree (not tracked):
  `harness-g1-representative.json`, `harness-g1-stress.json` and
  `harness-g1-stress-marquee-fix.json`.

## Results

### Representative board, night run (exit 0, 15 of 15 pass)

| Check | p95 | Worst run | n | Target |
| --- | --- | --- | --- | --- |
| Cold open, view | 1232 ms | 1549 ms | 40 | 2000 ms |
| Cold open, editor | 1383 ms | 1730 ms | 40 | 2000 ms |
| Frame interval, pan / zoom / drag / marquee / resize / hover / ink | 16.7 to 16.8 ms | 16.8 ms | 1070 to 1075 each | 20 ms |
| Feedback, select | 32.9 ms | 34.1 ms | 50 | 50 ms |
| Feedback, key-move | 32.4 ms | 46.8 ms | 50 | 50 ms |
| Feedback, drag-begin | 31.8 ms | 32.1 ms | 50 | 50 ms |
| Feedback, create | 33.5 ms | 33.9 ms | 50 | 50 ms |
| Feedback, type | 33.7 ms | 33.9 ms | 50 | 50 ms |
| Feedback, ink | 32.3 ms | 32.4 ms | 50 | 50 ms |

### Stress board, night run (exit 3, 14 of 15 pass, marquee not measured)

| Check | p95 | Worst run | n | Target |
| --- | --- | --- | --- | --- |
| Cold open, view | 1278 ms | 1332 ms | 40 | 4000 ms |
| Cold open, editor | 1756 ms | 1956 ms | 40 | 4000 ms |
| Frame interval, pan / zoom / drag / resize / hover / ink | 16.7 to 16.8 ms | 16.8 ms | 1069 to 1072 each | 33 ms |
| Frame interval, marquee | none | none | 0 | 33 ms |
| Feedback, select | 33.2 ms | 33.9 ms | 50 | 100 ms |
| Feedback, key-move | 69.5 ms | 84.5 ms | 50 | 100 ms |
| Feedback, drag-begin | 42.6 ms | 43.1 ms | 50 | 100 ms |
| Feedback, create | 78.7 ms | 81.7 ms | 50 | 100 ms |
| Feedback, type | 33.5 ms | 33.6 ms | 50 | 100 ms |
| Feedback, ink | 32.0 ms | 32.7 ms | 50 | 100 ms |

### Stress board, rerun with the harness fix (exit 0, 15 of 15 pass)

| Check | p95 | Worst run | n | Target |
| --- | --- | --- | --- | --- |
| Frame interval, marquee | 16.8 ms | 16.8 ms | 1071 | 33 ms |

The other 14 checks of the rerun pass again, on a loaded machine: opens 1016.7 ms (view) and
1360.4 ms (editor) against 4000 ms; frames 16.7 to 16.8 ms, with one long task of 62 ms during
resize; feedback 30.5 to 89.5 ms, worst run 93.4 ms (key-move), against 100 ms.

## Notes

- The frame interval sits at one 60 Hz frame (16.7 ms) on both boards. These numbers show the
  editor keeps up with the display; they do not show how much headroom it has.
- On the stress board, key-move and create take about twice as long as on the representative board
  (69.5 and 78.7 ms against 32 to 34 ms). Both stay within the stress limit. They are the first
  checks to watch if the stress board grows.
- The planted regressions (G3) were proved by day on 2026-12-19 with small samples; see the DG-544
  log.
- Gaps: one machine (the owner's development Mac), headless Chromium only, Light only (the G1 row
  names no theme), no tablet.
