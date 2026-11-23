# Security follow-ups left by the DG-64 hardening Update Log

## 2026-11-23

* **Browser walk step merged (opus reviewer, round 2 PASS)**: securityHeadersWalk proves in a real browser that served Markdown and uploaded SVG run no script under the served CSP, and that a cross-origin POST, a forged Origin, and a missing or wrong token are refused with nothing written while same-origin controls save. Two walk fix rounds: the server's CORP header hid the cross-origin answer (now read on the wire), and Playwright's route.continue kept the real Origin (now forged through the context's request API). Walk `--only securityHeadersWalk` green, 40/40 in 48 s. All four milestones met.

* **Three deliverables merged on wp/DG-440 (opus reviewers, PASS)**: the export record's transaction checks every drawn part again (round 1 PASS); the SVG check refuses unprefixed XHTML elements and non-local URL attributes, reads srcset candidates, follows the XML name rules for character references, refuses hidden markup in comments and any `<` in CDATA, and its slow-input test runs each case in a worker with a deadline (two rounds, then a CDATA follow-up); the YAML bounds guard the three-way merge, the proposal merge view, reconcile, review overrides and the import plan (two rounds: the import test first only simulated the behaviour, and a legacy part past the bounds was falsely flagged as changed). The story readers and the other stored-text readers moved to DG-441. The browser walk step is in review.

* **Started (branch wp/DG-440, base c138d81e)**: Follow-up of DG-64 (landed as c138d81e). Three bounded deliverables run in parallel (export-record access check, YAML bounds on stored-revision read paths and the import plan, the SVG XHTML and slow-input gaps); the browser CSP/XSS/CSRF walk step runs last and solo. The story readers' YAML bounds wait for the story session's items (DG-406, DG-361, DG-363 to DG-371, DG-411).

* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
