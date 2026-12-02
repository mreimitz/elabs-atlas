# Search: arrow keys keep the selected row in view Update Log

## 2026-12-02

* **Built (branch `wp/DG-517-arrow-keys`, not landed)**: ArrowUp and ArrowDown now scroll the result list by the least that shows the whole selected row (nearest edge, no smooth scroll). The effect sits next to `setListEl` in `src/shell/search-modal/search-modal.tsx`; a `byKey` flag set only by the arrow branch of `onKeyDown` gates it, so a row the pointer selects never scrolls the list, and a pointer move clears the flag. Open tab's kept scroll position (DG-484) is untouched: Shift+Enter does not set the flag.
* **Home and End**: not routed. The key table in the search contract (RS-38 contract 4, section 9) lists Up and Down only, so Home and End stay caret keys in the question field. `nextSelection` already knows both and was not changed; the scroll effect follows any keyboard selection, so routing them later needs no scroll change.
* **Test**: `scripts/tests/search-modal-scroll.test.mjs` mounts the shipped `SearchModal` with twelve Recent rows in a 200 px list; ArrowDown eight times keeps each selected row inside the list, ArrowUp brings the list back to the top, and a pointer-selected row leaves `scrollTop` alone. Fail-without-fix: with only the `search-modal.tsx` change reverse-applied the first test fails ("row 5 is fully visible", actual false, expected true); restored, both pass.
* **Walk**: `searchKeyboardScrollWalk` (step 24d-2) added beside DG-484's search steps in `scripts/tests/managed-e2e-browser.mjs`, light and dark. Not run: the lead runs it, so the walk milestone stays open.
* **Review fixes (same day)**: the reveal now starts from a group's heading when the selected row is the first of its group, and sets `scrollTop` to 0 for the first group, so ArrowUp back to the first row shows the first heading (the walk's `scrollTop === 0` check can pass). The test's fake layout has the list's 4 px top padding and 32 px group headings; with only the `src/` change reversed it fails ("the first group's heading shows again", actual 36, expected 0), restored it passes. `byKey` is set only when the key changes the selection and reset when the window opens. The walk hovers the last row after checking it is in the viewport and asserts that row has `aria-selected="true"`.
* **Home and End (supervisor decision)**: supervisor elabs-atlas-75 confirmed on 2026-12-02 that Home and End stay caret keys in the question field per RS-38 contract 4 section 9; the goal's Home/End is read that way. The scroll effect follows any keyboard selection, so a later contract row routing them needs no scroll change.
* **Walk (lead, 2026-12-02)**: `pnpm gate --walk -- --only searchKeyboardScrollWalk` green on the rebased branch (base fdab9801), light and dark, 255 s; `pnpm typecheck` exit 0. All three milestones are met; the item retires after it lands.
* **Re-review PASS (lead, 2026-12-02)**: on 1e54e663. Two non-blocking points applied by the lead: the first row of the first group always resets the list to its top (also when only the 4 px top padding was scrolled off), and the pointer test in `search-modal-scroll.test.mjs` is a regression guard for milestone 3 (it passes without the fix by design), not a bug-fix test.
* **Ran**: the seven search-modal test files (70 tests, all pass), `pnpm typecheck`, ESLint and Prettier on the changed files, `pnpm words:check`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 0 milestone(s) ticked. (task board waived)

## 2026-12-01

* **Wind-down status (lead, 2026-12-01, owner stop for the night)**: not started; no branch. No dependency, but it touches the result list that DG-483 and DG-484 change, so it starts after both land.
* **Next concrete step**: brief an experience engineer (sonnet: well-specified UI) with the three milestones on main's head once DG-484 has landed; the walk step goes beside DG-484's search steps.
* **Initialization**: Created roadmap item [item.md](item.md).
