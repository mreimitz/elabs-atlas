# Block handle menu and Block side panel Update Log

## 2026-10-26

* **Build (branch `wp/DG-193-block-panel`)**: Block handle menu (Edit, Turn into, Duplicate, Move up, Move down, Copy anchor link, Delete; Cmd+D and Cmd+Backspace one undo each), the Block panel docked right with Content/Appearance/Layout tabs, label bars removed (name in the grip tooltip and panel header), Duplicate in the floating toolbar. Node test `scripts/tests/document-block-panel.test.mjs`; walk step `blockPanelWalk`. Milestones not ticked; awaiting integration review. Rebased onto main `c4564635` (after DG-191): an outside edit (Source, a restored revision) still replaces the editor's text and the panel stays on its block, while a save's new heading ids are set in place; a block added inside a container nested with equal fences saves with no blank line before the closing fence. The panel docks at the workspace's right edge, right of the preview, as the diagram Inspector docks (18rem, the preview gives up the room; a phone keeps the overlay). Keyboard: Tab in the text focuses the caret block's handle menu button, Enter or Space opens the menu, Escape returns the focus to the button (`scripts/tests/document-block-handle-keyboard.test.mjs`).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 5 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
