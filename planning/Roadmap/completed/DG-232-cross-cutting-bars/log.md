# Cross-cutting bars Update Log

## 2026-10-25

* **Follow-up fix on main** (`d48a424a` to `1173a781`): the lead's screenshot review of merged main found stray port dots where absorbed flows would attach, the Sign in label drawn across its line, and a stale `Visual` radio name in walk step 21b2. Port dots now skip flows with `route.crosscut` and the lifted route draws its own end dots; the label sits `LABEL_GAP` beside its line; the walk reads `Visual view (L)` and checks the dots and the label's drawn row. Fail-without-fix proof for both unit fixes (ports 2 tests, label 2 tests); crosscut walk step passed on a scratch hosted server; lead checked the diff and the screenshot. The tall-label header check now tests the drawn row (`labelInk`) instead of the whole cluster box, with a new assertion that the drawn row is the cluster's top row (accepted by the lead: the empty rows below are not drawn). `pnpm gate`: 4089 pass, 2 fail under load average 191 (`gate.test.mjs` stamp test passes alone; swimlane F3 timing), 1077 s; not re-run after a planning-only rebase.
* **Open follow-ups moved to DG-241**: refit after drag, story markers and selection for absorbed flows, a single node as a bar.
* **Landed on the integration branch** `wp/rs19-int` at `c84b7414` (commits `8f170ea5` to `c84b7414`), after three review rounds: round 1 FIX (the lifted route started on a member box, its label could sit over a zone header, the label was lost when flows were written out of id order), round 2 FIX (lifted routes left out of crossing hops; two bars on one side of a parent not rejected; missing fallback-start and tall-label assertions), round 2 fixes checked by the lead with a fail-without-fix run of the hops tests. Owner decision 2026-10-25: a crosscut bar is a zone only; a single node as a bar is later work. `pnpm gate` after the rebase: every step green except the known swimlane `F3: performance budgets` timing flake (3782 ms under load), which passes 87 of 87 alone.
* **Open follow-ups**: refit the lifted route after a node drag; story markers and selection for absorbed flows; a single node as a crosscut bar; the acceptance wording `route.via` reads `route.crosscut` in the build.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02. 4 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
