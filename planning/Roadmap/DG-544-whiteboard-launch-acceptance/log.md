# Whiteboard launch acceptance Update Log

## 2026-12-19

* **Status**: set to `active`; the supervisor assigned the item (base fda8626f35). All eight dependencies are retired on main.
* **Plan, five slices** (one squash commit and one READY each; the item writes no feature, and a failure found here is fixed in a commit that names its owning item, with fail-without-fix proof):
  - S1, the journey: walk step `whiteboardJourneyWalk` (G5, with G7's live and approved routes) and the DB suite `managed-mcp-whiteboard-journey` (G6, local half). Pass: at every stop (editor, Document, Story, review link, PDF) the Reader sees placeholders and the second reader the restricted source's content; the live route shows an unapproved revision only to those who may see it and the approved route the approved one; the MCP journey ends with the browser's object counts, scopes and revisions, and the Reader's key sees placeholders and is refused writes. Fail: any stop shows restricted content to the Reader, or any write by the Reader's key succeeds.
  - S2, access and devices: walk step `whiteboardAccessWalk` (G9 keyboard only in Dark, G10 phone reader at 390x844 in Light and Dark, G11 reduced motion). Pass: every action reachable by keyboard with focus visible; controls at least 44 px, no horizontal page scroll, steps and Explore work; no transition under reduced motion.
  - S3, Present: `presentWalk` extended with a story whose scene is a board (G12). Pass: both windows show the same step through the board's steps, and the audience falls back to the static view when it cannot go live.
  - S4, timing: frame-delay and first-paint plants on the editor surface through the harness, the snap-offset plant on the study surface (G3), and the night command for G1. Pass: each plant makes G1 fail and pass again once removed (a small daytime sample); the full run is the supervisor's, in the night window below load 4.
  - S5, reruns and paperwork: G4 (recovery, media and durable-recovery walks, DB suite `managed-content-idempotency`), G13 (`managed-mcp-guide-size`), the finding, the paired-study kit (G14), the tablet run sheet (G2), the deployed-build run sheet (G5 to G8), the release-notes draft (G15); then the owner-only and live-only lines move to DG-456 and the item retires.
* **Supervisor product call 2026-12-19**:
  - Q1, stress thresholds: `wb-stress`, desktop only: feedback p95 at most 100 ms, frame interval p95 at most 33 ms, cold open p95 at most 4 s. Tablet thresholds come from the owner's first tablet run.
  - Q2, hosted lines: G5 to G7, and G8 against a local render service, run on a local production build (`--ephemeral`) as the integrated proof; a run sheet covers the rerun on the deployed build.
  - Q3, timing runs: G1 and G3 run only in the night window below load 4, by the supervisor; by day the harness is built and dry-run with a tiny sample, enough to prove the plants make G1 fail and pass again.
  - Q4, plants: the snap-offset plant stays on the study surface; the frame-delay and first-paint plants go on the editor through the harness; no plant hook in product code.
  - Retirement: steps only the owner or a live system can do (G2 tablet, the deployed G5 to G8 rerun, G14 study, G15 owner read) move to DG-456 at S5 and the item retires (owner rule 2026-10-11). The render and Present proofs the item keeps out of DG-456 are proved here, locally.
* **S1 built** (tests only; no product code changed): walk step `whiteboardJourneyWalk` (`scripts/tests/helpers/whiteboard-journey-walk.mjs`, shape shared with the DB suite in `scripts/tests/helpers/whiteboard-journey-shape.mjs`) and DB suite `managed-mcp-whiteboard-journey` (`scripts/integration/managed-mcp-whiteboard-journey.test.mjs`, listed in `scripts/db-suites.mjs` with 30 s in the durations file). The shared board helper `sharedBoards` gained an optional folder argument (default the Personal root, as before) and lists folder-owner grantees as owners; every other caller passes only reader or contributor grants, so their boards are unchanged.
* **S1 checks**: DB suite 6/6 (18.6 s); walk `--only whiteboardJourneyWalk --render` exit 0, 84 checks passed, none failed (step 136 s); suite-list unit tests 50/50; the unit tests that read the walk script 95/95; words, Prettier and ESLint clean. A read-only diagnostic print was removed after the green walk run; the walk was not rerun for it.
* **S1 observations (G5, G7)**: The board PDF from the Export dialog draws every placement as its neutral placeholder for every reader, by DG-542's design (an export reads only the board's own version), so the walk asserts the owner's and the Reader's PDFs are identical and hold no restricted words; the second reader's restricted content is proved through the Document print instead. On the live route the administrator sees the unapproved revision, the folder-owner second reader sees the approved revision, and the Reader sees a placeholder; the approved Document and Story show the approved revision. Exact revision ids are asserted in the DB suite only. The journey uses a team folder because a Personal folder lets readers read drafts.

## 2026-12-07

* **Product call: desktop thresholds (elabs-atlas-4b, the session that sets the repository order)**: Feedback p95 at most 50 ms, frame interval p95 at most 20 ms, and cold open p95 at most 2 s on a production build, on the representative board and the owner's Mac. The tablet thresholds and the stress board are not fixed yet.

## 2026-12-05

* **Owner decision**: should DG-532 retire with only the tablet session open, its tablet rows (S8, tablet half of S2) become a launch gate here; the release still waits for them.
* **Owner decision**: the reference tablet is the owner's Android tablet, the same device as in DG-532.
* **Owner decision**: the release waits for both the hosted render proof (DG-382) and Present mode (DG-291); DG-291 added to `depends_on`, and neither proof moves to pilot acceptance. The desktop reference device is the owner's development Mac; the tablet is still to be named.
* **Hardening**: Added DG-545 and DG-540 to `depends_on`: DG-545 is the new precision slice, and DG-540 was only reached through DG-541 before DG-541 moved earlier. DG-382 stays; said exactly which milestone needs the hosted render service and which needs Present mode (DG-291), and raised with the owner what happens if either is still open. Specified the paired study (who runs it, six tasks, counterbalanced order, comparison by class only), repetitions per percentile, the planted regressions, and an executable acceptance table. Thresholds stay starting targets until DG-532 measures them.
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
