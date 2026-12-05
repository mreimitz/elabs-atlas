# Pack test kit covers the first edition's checks Update Log

## 2026-12-05

* **Kit 1.1.0 landed on main (code, not yet released)**: The capability modules (core, server, render, fixtures, build results, validation, harness, node and Vite surfaces) replace their planned stubs; every published name is pinned `available` in `scripts/tests/helpers/pack-test-kit-exports/` and documented in `docs/organization-pack.md` ("The pack test kit", including "Moving checks to kit 1.1"). The builder gains the `test-kit-data` stage (presentation fixtures and the authoring package's sources), so `presentation-fixtures` and the authoring-package build and check resolve there; `pnpm smoke:builder` probes them. Hardening round: orphan guard for check processes, isolated Vite servers, scoped `.dockerignore` exclusions under the measurement and dialect fixtures. Main's `validateDocumentPrint` (native print) is kept and pinned. Every deliverable passed a read-only reviewer; item-branch gate green after merging main (853 s, 1,318 unit files). Milestones 2 to 5 stay open until a built builder image runs the first edition's checks (image build and the release are owner-approved steps); milestone 6 needs that release. The 0.1.0-rc.3 complete DB failure (library folder page 152 ms) is fixed separately on main (`perf(library)`).
* **Classification (milestone 1)**: finding committed (wp/DG-529-a, 278af65d4): 325 refused imports in 131 files, 76 modules, 102 probe files, each with a disposition; seven-deliverable split. Owner chose option C (capability façades). Lead review: counts re-summed against the evidence, words guard and Prettier clean.
* **Evidence refresh**: Against the 0.1.0-rc.3 builder the edition still reports 325 unsupported imports in 131 check files, plus two runtime failures (the `presentation-fixtures` kit file is missing from the builder; the authoring-package command is absent). Milestone 1 counts updated and a builder-completeness milestone added. Owner decisions recorded.

## 2026-12-03

* **Initialization**: Created roadmap item [item.md](item.md).
