# Whiteboard editor study and foundation decision Update Log

## 2026-12-20

* **Milestone audit (read only, at main c6eb98922; nothing run)**: the shipped editor (DG-534) and the launch acceptance (DG-544, retired today) cover this item's open milestones. Classification: (a) met, (b) buildable here, (c) owner or device, to DG-456.
  - Milestone 1, study build: **(a) met.** Commit c4b01c976 (fixes 4c8059de5, 245f4d47d) built the study surface behind `?wb-study`: pen stroke and erase, two preview types, frames, keyboard, image drop and paste, snapping and resize at 25%, 100% and 400% (`whiteboard-study-browser.mjs` S4, 18 drags), Add connected item, Paste as stickies, Tidy selection, three Story stage stops. S4 ran 72 of 72 on 2026-12-19 (DG-544 log). Both themes: the shipped editor draws colours from theme tokens only (`src/whiteboard/scene.ts`); Dark is proved by DG-544 G9 and G10.
  - Milestone 2, baseline: **desktop (a) met** by DG-544 G1 (night run on fb501e216, stress rerun on 7d761fae9; finding `docs/findings/2026-12-20-whiteboard-launch-timing.md`). The run's JSON names the device (owner's development Mac, Apple M4 Max, 16 cores, 64 GiB, macOS darwin 25.6.0), browser (Chromium 153.0.8010.12, headless), viewport 1440×900, refresh 60 Hz (measured frame clock), commit, round trip 50 ms emulated (60 and 52.9 ms measured), repetitions (40 opens, 5 runs of 200 frames, 50 samples) and traces. **Tablet (c)**: already DG-456 (G2, tablet run sheet of 2026-12-19).
  - Milestone 3, foundation: **(b) a record only, made here.** See the product call below.
  - Milestone 4, thresholds: **desktop (a) met**: representative 2026-12-07 and stress 2026-12-19 (Q1), written into DG-544 and passed there. **Tablet thresholds (c)**: set by the owner's first tablet run, DG-456 G2.
  - Milestone 5, planted regressions: **(a) met.** DG-544 S4 checks 2026-12-19: frame-delay plant FAIL (pan p95 33.4 ms against 20), first-paint plant FAIL (opens 4834 and 4929 ms against 2000), snap-offset plant 36 of 72 FAIL and 72 of 72 without it. DG-534 log: 100 ms planted input work fails all five feedback actions; a 3 s freeze fails the open.
  - Acceptance rows: S1 met (`whiteboard-fixtures.test.mjs`); S2 desktop met (G1); S4, S5 met (above); S6 met (DG-544 G4 walks); S7 met (`whiteboardAccessWalk` G9); S8 is DG-456 G2; S10 is this entry.
* **Product call (Whiteboards product owner): foundation.** The foundation is candidate B, an own SVG scene layer: the shipped editor (`src/whiteboard/editor/whiteboard-editor.tsx`) draws the board with its own SVG renderer and imports no flow canvas. Candidate A (objects as flow-canvas nodes, the study surface) is rejected on the latency verdict of 2026-12-06 (DG-534 log): drag-begin feedback about 104 ms and create about 95 ms (249 ms on the stress board), caused by every object re-rendering on selection or tool change and per-object toolbars restyling the board. B carries the fixes (per-object store subscriptions, one selection overlay, stable handlers) and meets every desktop threshold on both boards (G1). Candidate C was not needed. Deviation: A and B were not timed under one script on one build; A's numbers are loaded development-server runs. Accepted, because B passes on the production build and A's causes are structural.
* **Product call: S10 needs no separate finding.** This entry plus the DG-544 timing finding name the foundation, the rejected candidate and its failing checks, and the thresholds.
* **Product call: S9 timing in Dark is not run.** No drawing or input path branches on the theme, and Dark is proved functionally. S3 (held previews) is not rerun on the shipped editor; G1 feedback passes. Both are recorded as gaps.
* **Closure path**: nothing to build. Reword milestones 2 and 4 to the desktop, with the tablet half in DG-456, as the owner decided on 2026-12-05. Reword milestone 3 to "recorded in the log, 2026-12-20". Then retire with `/complete-roadmap` (no `--keep-milestones`).

## 2026-12-07

* **Product call: desktop thresholds (elabs-atlas-4b, the session that sets the repository order)**: Feedback p95 at most 50 ms, frame interval p95 at most 20 ms, and cold open p95 at most 2 s on a production build, on the representative board and the owner's Mac. These are the starting targets unchanged. The tablet thresholds and the stress board stay open here and in DG-544.

## 2026-12-06

* **Landed**: the study build (fixtures in the final shape loading through the whiteboard kind, the timing harness with held previews, hosted save and recovery for S6, and the S4, S6 and S7 browser scripts), reviewed PASS after three S6 rounds. Checks on the rebased head: whiteboard unit tests 184/184, typecheck, organization words. The desktop baseline, the foundation finding (S10) and the retirement follow in a planning commit.
* **Product call**: a save whose answer was lost is matched against the base it was sent from; when the search reaches 1000 revisions without finding it, the study offers only Discard with "Couldn't check whether your last save landed. Reload to see the board."
* **Carry-over to DG-534**: a lost save that lands after Try again read the head still re-applies the edit once (reviewer probe P7), and an unreadable head leaves Discard without a way out; both are recorded for the editor build.

## 2026-12-05

* **Status**: set to `active`; the Whiteboards orchestrator dispatches the study build (base dd6c6908f).
* **Owner decision**: the Android tablet has a supported pen; the owner runs the tablet session this coming week once the study build is ready.
* **Owner decision**: if the tablet session is the only open step, the item retires on the desktop evidence and the tablet rows move to DG-544 as a launch gate; DG-534 does not wait for them.
* **Owner decision**: the reference tablet is the owner's Android tablet. Both devices are now settled; exact model details are recorded with the baseline.
* **Owner decision**: the desktop reference device is the owner's development Mac; the owner still names the tablet before the tablet run.
* **Hardening**: Grounded the study in the code (no free-form canvas exists; candidates A, B, C named), corrected the harness claim (`load-managed.mjs` is HTTP only), and added fixture generation and versioning, the measurement table, repetitions and the three planted regressions.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
