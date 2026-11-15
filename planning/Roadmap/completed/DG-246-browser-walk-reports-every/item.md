---
type: "Roadmap Item"
title: "Browser walk reports every failing step and runs selected steps alone"
description: "One hosted browser walk run lists every failing step instead of stopping at the first, and a session can re-run only the steps its change touches against a running dev server in minutes."
tags: ["roadmap", "DG-246"]
timestamp: "2026-10-26T09:22:13Z"
status: "done"
---

# Browser walk reports every failing step and runs selected steps alone

## Goal

One hosted browser walk run lists every failing step instead of stopping at the first, and a session can re-run only the steps its change touches against a running dev server in minutes.

## Why it matters

On 2026-10-25 the walk ran 27 times between 15:34 and 19:39; each run ended with exactly one failure because a step's exception aborts the whole script, so about four hours went to serial reruns that each surfaced one problem. Most stops were steps made stale by UI merges (DG-186, DG-188, DG-190, DG-197, DG-234, DG-243) whose sessions could not run the affected steps alone; about three were timing flakes.

## Milestones

- [x] Each top-level walk step is isolated: a thrown error is recorded as that step's failure with a screenshot, the run continues, and it exits non-zero with the full list; a deliberately broken early step still lets later steps run and report.
- [x] --only <step>[,<step>] and --from <step> run selected steps against a running pnpm dev:managed and through pnpm gate --walk, each step doing its own sign-in and setup; --only explorerWalk finishes in under 3 minutes on a running dev server.
- [x] The gate prints the failed step names and the exact --only command to re-run them.
- [x] Instructions: a session that changes UI runs the walk steps its change touches with --only before merge; the full walk runs once per batch on main. No check is weakened or skipped.

## Log

- 2026-10-25: built and merged. Each step runs on its own (`runSteps` in `scripts/tests/managed-e2e-browser.mjs`): a thrown error or failed check fails that step with a screenshot and a `report.json` entry, a step whose declared need failed is skipped with a "needs X" line, and the run ends with `WALK FAILED STEPS:` and the `--only` command. `--only` and `--from` (selection in `scripts/tests/helpers/walk-steps.mjs`) work with `--origin` and through `pnpm gate --walk -- …`; the gate prints the failed steps and the rerun command (`walkRerun` in `scripts/gate-plan.mjs`). The rule is in `.claude/rules/one-hosted-ui.md` and `docs/testing.md` ("Running walk steps alone").
- Proof: a deliberately broken `editWalk` (throws) and `keysWalk` (failed check) let every later step run, `parityWalk` was skipped as needing `keysWalk`, and the rerun command was printed; the breaks were removed. `--only explorerWalk` against a running throwaway `pnpm dev:managed` took 155–164 s. `pnpm gate --full` green on the final tree.
- Open: the full `pnpm gate --walk` on the result reached every step for the first time and failed 13 of 77: `copyTableWalk`, `documentChangeAwarenessWalk`, `documentMediaWalk`, `whitepaperWalk`, `designChangesWalk`, `brandBlocksWalk`, `illustrationAssetWalk`, `illustrationKindWalk`, `structureBlocksWalk`, `detailsPanelWalk`, `detailsPanelHomeWalk`, `inviteWalk` and `referencePickerWalk`. Run alone, the first twelve fail again and `referencePickerWalk` passes (order or load); `escapeLayersWalk` also fails, because its own deliberately routed save 500s trip the end-of-run 5xx page check (now credited to the step that saw them). They were never reached on main before, which always stopped earlier. Owner decision 2026-10-25: merge now and hand the failing steps to the sessions that own those screens; this item stays active until one full walk on main is green.
- 2026-10-25: the fourteen failing steps fixed on `wp/dg-246-walk-green` (base `9e557172`). Two product fixes, each with a unit test shown to fail without it:
  - An Escape pressed while only a closing menu is still fading out now reaches the app, so one Escape right after a File menu choice closes the Details panel it opened (`passClosingEscape` in `src/shell/layer-stack.ts`).
  - A Details panel opened just before its page shows survives React's development double mount (`detailsPanelActions.shownOn` in `src/managed/details-store.ts`).
- Walk checks updated to the current intended behaviour, none dropped:
  - The card's Delete and Copy table actions moved into menus.
  - The illustration fixture draws paths since DG-182, and the processor's gear lies over its box.
  - Brand-ui strokes a series line with a gradient.
  - The pages preview and the Source editor choice are remembered for the person, and a phone has no editor choice.
  - An own draft's opens count as no view; a reader's open and reload are one view, with no readers list.
  - A row menu without room below opens above its button.
  - The hosted design-art route has a path parameter.
  - The visual toolbar draws a block's tools a frame after the caret arrives.
  - escapeLayersWalk's routed save 500s are marked as expected.
- Proof: all fourteen with `--only` against a throwaway `pnpm dev:managed` (ten passed together, the other four after their fixes); `pnpm gate --walk -- --only documentMediaWalk,whitepaperWalk,designChangesWalk,brandBlocksWalk,inviteWalk,escapeLayersWalk` green (243 checks).
- 2026-10-26: merged as `63fc737f`. The full `pnpm gate --walk` on main passed all fourteen and failed four others:
  - `publicCoOwnerWalk`: a folder delete 503 at `policy-lock` (55P03), the known lock-timeout flake (DG-152).
  - `adminWalk`: passed, then the end-of-run 5xx check saw `GET /api/v1/public` 500. It was a dev proxy `socket hang up`; the server never answered 500.
  - `folderPublishWalk`: Chris's sidebar was back on the icon rail at the folder's row menu. Run alone it passes, so it was load.
  - `referenceDrawingWalk`: a product bug. With no search text the reference picker's Diagrams filter read one page of each list, and the server lists in id order. Once a person had more than one page of documents, a diagram just made could be missing. This is also why `referencePickerWalk` failed only in the full run.
- The fix, on `wp/dg-246-picker` (base `63fc737f`): with no text the candidates read every page (at most five) and offer the most recently changed first (`src/managed/authoring/items.ts`). Its unit test fails without the fix.
- Proof: `pnpm gate --walk -- --only folderPublishWalk,referenceDrawingWalk,referencePickerWalk` green (51 checks).
- 2026-10-26: merged as `f13df40f`. The full walk on main failed 2 of 80 steps, both passing alone (82 checks); the supervisor recorded them as load flakes:
  - `designChangesWalk`: the artwork shelf was measured while every piece was still 0 wide; the screenshot shows five to a row.
  - `escapeLayersWalk` (dark pass): after Escape on the Create dialog's folder list and a click where it was, the dialog was gone. Cause not proven.
- The supervisor's full walk on main at 03:38 UTC passed both and failed only `detailsPanelWalk`, which is outside this item.
- Owner decision 2026-10-26: harden the two checks, then one more full walk on main. On `wp/dg-246-harden` (base `fec093f2`): the shelf's rows are measured once layout has run (up to 10 s, same condition), and a new check reads the Create dialog's state right after the Escape, so a repeat says whether the Escape or the click closed it. Proof: `pnpm gate --walk -- --only designChangesWalk,escapeLayersWalk` green (84 checks).
- 2026-10-26: merged as `15d4acd8`. The full `pnpm gate --walk` on main passed 80 of 81 steps (1841/1842 checks). `escapeLayersWalk` failed in the dark pass, and the new check showed the Escape left the Create dialog open, so the click closed it. Cause: a stale step. By then Bea has enough Personal folders that the picker's list scrolls, and the step clicked the centre of the last tree row, which lay below the list (y 1010), outside the dialog.
- The fix, on `wp/dg-246-scroll`: the step clicks the last row the list shows. Proof with 12 seeded folders and `--only escapeLayersWalk`: the old step fails ("the Create dialog closed; clicked at 1017,1010"), and the new one passes in both themes ("the last of 10 shown rows of 18", 53 checks).

## Linked research

No linked research yet.
