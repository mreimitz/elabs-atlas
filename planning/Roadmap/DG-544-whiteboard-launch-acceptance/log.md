# Whiteboard launch acceptance Update Log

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
