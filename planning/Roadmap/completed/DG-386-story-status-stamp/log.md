# Story status stamp: Draft on exports of an unpublished version Update Log

## 2026-11-23

* **Owner answers (AskUserQuestion)**: D5 "Off by default": an export of an unpublished version gets no stamp unless the story asks for one. "No new switch": the export dialog gains no control; the stamp follows the story's own setting. Milestones rescoped in [item.md](item.md).
* **Design choice**: the stamp's place is the design's existing fixed text zone `confidentiality` (the default design has one at the foot of every layout, and the renderer already draws its text; nothing filled it). Compared with a new fixed text kind `stamp`: that adds an enum value to three schemas, the design editor and the importer for the same look. Chosen: reuse. Assumption: a `stamp` word is drawn on head and publication alike (the owner chose no state-driven stamp); removing the key removes it.
* **Export record**: the stamp word goes into the record's audit details and the `ExportRecord` answer (`stamp`, null when none); no new column, so no migration.
* **Default design measured**: the stamp place now lies outside every content region of every layout (31 regions, `scripts/tests/story-stamp.test.mjs`). The title-content-image layout narrows it to 800 wide so it stays in the left column; the design's version is unchanged, so organisations already seeded keep the old geometry until they take the new design. The full-canvas image layout has no place outside its figure: there the stamp is drawn over the image, as the page number is.
* **Walk**: new step `storyStampWalk` (Present and the print page show the stamp; a story without the key shows none).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 5 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
