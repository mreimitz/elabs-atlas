# Block-editor shell and Figure editor Update Log

## 2026-10-26

* **Built on `wp/DG-195-figure-shell`** (base 2be35a1f): the block editor shell (`block-editor-shell.tsx`) on the DG-188 dialog shell, with a header (thumbnail, full title, kind and location, Open, Replace), Content / Appearance / Layout tabs, and the preview on the left. The figure editor runs on it: crop mode behind a Crop button (handles and the four percent fields only there, Show everything, Done), width as a slider plus a number field, and Replace as a step inside the same dialog that reuses the reference picker's list and preview (`ReferencePickerPanel`); the old "Change diagram" window and its same-kind toast are gone. A picture has no Appearance tab, no Open and no Replace. The block handle's Edit opens the new shell for pictures and figures.

* **Evidence**: `media-editor-round-trip.test.mjs` (15 fixtures captured from the old window's Apply output before the change, unchanged after it); `pnpm gate` green; walk step `blockEditorShellWalk` (crop a figure and a picture in light and dark at 1440x900, checks the saved directive, reopen read-back, Cancel leaves the line, width redraw within 200 ms: 12 and 11 ms, then 27 and 25 ms). Two walks of the 13 affected steps, 547/547 each.

* **Interpretations for review**: Layout's height is the picture's shape; Page break is include's newPage; a picture's On a card sits in Layout; the same-kind refusal is a footer message in the dialog; Escape in Replace goes back to the tabs; the width number takes any whole number (the old slider stepped by 5); the crop stage is capped at 32dvh so crop mode fits at 1440x900; the header's location costs one extra read of the target document; the figure editor does not offer Apply and keep editing.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 6 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).
