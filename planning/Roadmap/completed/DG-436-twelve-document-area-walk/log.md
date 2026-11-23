# Twelve document-area walk steps pass on main again Update Log

## 2026-11-23

* **Initialization**: Created roadmap item [item.md](item.md).

* **Delivered on `wp/DG-436`** (base main 3dbac6ed). Cause per step:
  - Outdated expectations (stored heading ids, DG-317/DG-408): atlasLinksWalk (host heading `{#s-host}`), blockPanelWalk (Teal save compared exactly with the stored text), customerStoryWalk (seeded template read with its stored ids), documentTemplateWalk (autosaved text compared exactly, ids included), projectsPeopleWalk (`## v1.0.0 — 2026-10-20 {#v1-0-0}`).
  - Outdated expectations (shipped behaviour): documentContextMenuWalk (DG-209's Suggest a change on a plain selection), imageAssetWalk (DG-156's approval switches the reference to the Public copy), documentWalk (DG-375: the title is the reader's h1, the top bar a plain crumb), productPageWalk (DG-372 keeps the product name at DG-311's 40/44 beside the document's 44/48), documentGalleriesWalk (DG-372 wide track and DG-374 figure frame; coordinator default logged in open decisions).
  - Order dependency: customerStoryWalk opened the story with an earlier step's open sidebar (cookie `sidebar_state`), which narrowed the wide track below the row of four's four-column breakpoint; the step now starts from the shell's default, as other steps do.
  - productPageWalk 3c double read: not reproduced alone or in the failing order (one load, one read per asset); the step now names a second page load or dev-server update as a setup failure instead of counting it.
  - Product regressions fixed in code: documentChangeAwarenessWalk (DG-374 dropped the Updated mark from a changed part's Web figure; restored in `WebDiagramFigure`, test in `scripts/tests/document-figures.test.mjs`, fail-without-fix 22/23 then 23/23); explorerWalk (the List view's Name header could not shrink and an owner name was unbounded, so the table ran 1 px past a 420 px container at 1024 px; test in `scripts/tests/explorer-sort.test.mjs`, fail-without-fix 0/1 then 1/1).
  - Walk: all 12 steps `--only` on 0e4d2e75, 11 passed (explorerWalk failed, fixed after); explorerWalk alone on eb538aea green in 201 s. `pnpm gate` green on eb538aea (528 s).
* **Proof on merged main (supervisor, 2026-11-23)**: the whole walk on cf76de18 passed all twelve steps (after the per-step `--only` runs on the branch); landed as cf76de18. Milestone 3 met.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 0 milestone(s) ticked. (task board waived)
