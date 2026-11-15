# Media editor for pictures and embedded diagrams Update Log

## 2026-10-27

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 0 milestone(s) ticked. (task board waived)

## 2026-10-26

* **DG-195 build** (`wp/DG-195-figure-shell`): the media editor now sits on the block editor shell; crop handles show only in crop mode, the width has a number field beside the slider, and a picture's dialog has no Appearance tab. Apply writes the same directive as before (`media-editor-round-trip.test.mjs`, 15 fixtures); walk step `blockEditorShellWalk` crops a picture and a figure in light and dark. Aspect lock and pixel widths are not part of this build.

* **Audit**: milestones checked against main 8e3162e3's code and tests (not this log); Grammar and the one drawing function met and ticked; see "Open gaps (audit 2026-10-26)".

## 2026-10-17

* **Initialization**: Created roadmap item [item.md](item.md).
