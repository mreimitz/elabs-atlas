# Compare versions: scenes at full size Update Log

## 2026-11-23

* **Built**: a click or Enter on a changed scene pair opens both versions at full size, side by side or overlaid with a divider; J and K step through the changed scenes inside; Escape returns focus to the pair shown last. A restricted scene shows the server's placeholder at full size, and every sketch card says that it is one (pictures unavailable on this deployment, or this scene's picture could not be made).
* **Found and fixed**: on the hosted server a story's Compare versions never opened. The story page moved its document address to the story address and dropped `&compare=`; the hosted walk step failed on it twice before the fix. The page now leaves the address alone while a comparison is open. A version link (`&history=`) on a story is dropped the same way; not changed here.
* **Checks**: three browser checks in the history harness (fail with the product code reverted), walk step `storyCompareFullSizeWalk` green, `pnpm gate` green.
* **Design question and owner answer**: should the full-size view show the two versions side by side, one over the other with a slider, or both? Owner answer: both, with a switch. The view opens side by side; a two-way switch lays the new version over the old one with a draggable divider. The owner approved the switch and the divider as new controls.
* **Start**: item set to active.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 4 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
