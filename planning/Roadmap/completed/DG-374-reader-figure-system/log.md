# Document reader: figure system Update Log

## 2026-11-22

* **Landed 2026-11-22 (`d6b461f`)**: figure rules and remembered sizes ported from the spike and proved on the RS-33 figure fixtures (`sizeFigure`, `reserveFigure`, lane groups, `numberFigures`); the one Web figure frame for pictures, diagrams, stories, element cards and galleries, with number, caption, provenance, status badge and the lens switch; lane groups replace R3; every figure draws its frame before the references answer and remembers its drawn box (`atlas:figure-size:v1`); the masthead holds its remembered height; a 1900-block nested document draws again. Contract 2 §2 interpretation: a figure outside a lane group whose natural width fits the text track is `body`, wider is `wide`. Walk step 21t3d at 1392 and 900 px, both themes, with a strict reload height check. Reviewer: FIX in rounds 2 and 4, then PASS; carry-overs (story hold-lift test, caption clipping while held, figure marks tests) went to DG-378. Batch run log `planning/runs/2026-11-21-3.md`. Rebased batch (DG-375, DG-374, DG-377) on main `25d46e8`: `pnpm gate` exit 0, 723 s (78 files, 776 of 1027 unit tests). Browser walk on the batch before the rebase (`0ae3e93`, eight reached steps): exit 0, 502 of 502 checks, 330 s. DB suites the change reaches (11, for `document-includes.mjs` and `document-kinds.mjs`) are left to the test supervisor's proof run on merged main.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-08. 6 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
