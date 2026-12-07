# Whiteboard editor study and foundation decision Update Log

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
