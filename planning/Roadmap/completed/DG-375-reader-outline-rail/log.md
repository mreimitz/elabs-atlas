# Document reader: outline rail Update Log

## 2026-11-22

* **Landed 2026-11-22 (`f0e954d`)**: the outline rail model, component and stylesheet (`web-outline-rail.tsx`, `web-outline.ts`), read against the RS-33 outline fixtures; the rail from 1040 px and a 40 px Contents bar below it; `chaptersThatFit` retired (contract 3 §3); Edit this section stays on an entry's menu. Contract 3 §1 interpretation: on a Web document route the top bar's crumb is a plain name (`data-crumb-name`, `aria-current`) claimed through `page-title-store.ts` by every main hero, so the page has one `h1`; `productTreeWalk` 3b' and the More-menu check follow it. Walk step for the rail and Contents bar at 1392, 1039 and 390 px, light and dark. Reviewer PASS (round 1); integration fixes FIX then PASS. Batch run log `planning/runs/2026-11-21-3.md`. Rebased batch (DG-375, DG-374, DG-377) on main `25d46e8`: `pnpm gate` exit 0, 723 s (78 files, 776 of 1027 unit tests). Browser walk on the batch before the rebase (`0ae3e93`, eight reached steps): exit 0, 502 of 502 checks, 330 s. DB suites the change reaches (11, for `document-includes.mjs` and `document-kinds.mjs`) are left to the test supervisor's proof run on merged main.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03, DC-08. 6 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
